"use strict";
const express = require("express");
const { db } = require("../db/database");

const router = express.Router();

const DIARY_SELECT = `
  SELECT d.*, u.name AS author_name, u.role AS author_role, u.avatar AS author_avatar,
    (SELECT COUNT(*) FROM photos p WHERE p.diary_id = d.id) AS photo_count,
    (SELECT COUNT(*) FROM routes r WHERE r.diary_id = d.id) AS route_count,
    COALESCE(gp.verified, 0) AS author_verified
  FROM diaries d
  JOIN users u ON u.id = d.user_id
  LEFT JOIN guide_profiles gp ON gp.user_id = u.id`;

/* ---------- homepage ---------- */
router.get("/", (req, res) => {
  const diaries = db
    .prepare(`${DIARY_SELECT} WHERE d.published = 1 ORDER BY d.created_at DESC LIMIT 6`)
    .all();
  const featured =
    db.prepare(`${DIARY_SELECT} WHERE d.published = 1 AND d.featured = 1 ORDER BY d.updated_at DESC LIMIT 1`).get() ||
    diaries[0] || null;
  const galleryPhotos = db
    .prepare(
      `SELECT ph.*, d.title AS diary_title, d.slug AS diary_slug FROM photos ph
       JOIN diaries d ON d.id = ph.diary_id WHERE d.published = 1
       ORDER BY ph.created_at DESC LIMIT 5`
    )
    .all();
  const stats = {
    guides: db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='guide'").get().c,
    locals: db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='local'").get().c,
    diaries: db.prepare("SELECT COUNT(*) AS c FROM diaries WHERE published=1").get().c
  };
  res.render("index", { diaries, featured, galleryPhotos, stats });
});

/* ---------- all diaries + search & filters ---------- */
router.get("/diaries", (req, res) => {
  const q = String(req.query.q || "").trim();
  const region = String(req.query.region || "").trim();
  const difficulty = String(req.query.difficulty || "").trim();
  const role = String(req.query.role || "").trim();
  const author = parseInt(req.query.author, 10) || 0;
  const minDays = parseInt(req.query.min_days, 10) || 0;
  const maxDays = parseInt(req.query.max_days, 10) || 0;
  const minKm = parseFloat(req.query.min_km) || 0;
  const maxKm = parseFloat(req.query.max_km) || 0;
  const minElev = parseFloat(req.query.min_elev) || 0;

  const where = ["d.published = 1"];
  const params = [];
  if (q) {
    where.push("(d.title LIKE ? OR d.excerpt LIKE ? OR d.region LIKE ? OR u.name LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (region) { where.push("d.region LIKE ?"); params.push(`%${region}%`); }
  if (difficulty) { where.push("d.difficulty = ?"); params.push(difficulty); }
  if (role === "guide" || role === "local") { where.push("u.role = ?"); params.push(role); }
  if (author) { where.push("u.id = ?"); params.push(author); }
  if (minDays) { where.push("d.duration_days >= ?"); params.push(minDays); }
  if (maxDays) { where.push("d.duration_days <= ?"); params.push(maxDays); }
  if (minKm) { where.push("d.distance_km >= ?"); params.push(minKm); }
  if (maxKm) { where.push("d.distance_km <= ?"); params.push(maxKm); }
  if (minElev) { where.push("d.elevation_max >= ?"); params.push(minElev); }

  const diaries = db
    .prepare(`${DIARY_SELECT} WHERE ${where.join(" AND ")} ORDER BY d.created_at DESC LIMIT 60`)
    .all(...params);

  const regions = db
    .prepare("SELECT DISTINCT region FROM diaries WHERE published=1 AND region != '' ORDER BY region")
    .all().map((r) => r.region);

  res.render("diaries", { diaries, regions, query: req.query });
});

/* ---------- diary page ---------- */
router.get("/diary/:slug", (req, res) => {
  const diary = db
    .prepare(`${DIARY_SELECT} WHERE d.slug = ? AND d.published = 1`)
    .get(req.params.slug);
  if (!diary) return res.status(404).render("404");

  const photos = db
    .prepare("SELECT * FROM photos WHERE diary_id = ? ORDER BY sort_order, id")
    .all(diary.id);
  const route = db
    .prepare("SELECT id, original_name, format, distance_km, elev_min, elev_max, elev_gain FROM routes WHERE diary_id = ? ORDER BY id DESC LIMIT 1")
    .get(diary.id);
  const itinerary = db
    .prepare("SELECT * FROM itineraries WHERE diary_id = ? ORDER BY day_number")
    .all(diary.id);
  const more = db
    .prepare(`${DIARY_SELECT} WHERE d.published = 1 AND d.id != ? ORDER BY d.created_at DESC LIMIT 3`)
    .all(diary.id);

  // Author contact block
  let authorProfile = null;
  if (diary.author_role === "guide") {
    authorProfile = db.prepare("SELECT * FROM guide_profiles WHERE user_id = ?").get(diary.user_id);
  } else if (diary.author_role === "local") {
    authorProfile = db.prepare("SELECT * FROM local_profiles WHERE user_id = ?").get(diary.user_id);
  }
  const availability = diary.author_role === "guide"
    ? db.prepare("SELECT * FROM availability_ranges WHERE user_id = ? AND end_date >= date('now') ORDER BY start_date LIMIT 6").all(diary.user_id)
    : [];

  let embedUrl = null;
  if (diary.youtube_url) {
    const m = diary.youtube_url.match(
      /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/
    );
    if (m) embedUrl = `https://www.youtube.com/embed/${m[1]}`;
  }

  res.render("diary", { diary, photos, route, itinerary, more, authorProfile, availability, embedUrl });
});

// Route GeoJSON for the map
router.get("/api/diaries/:id/route.geojson", (req, res) => {
  const row = db
    .prepare(
      `SELECT r.geojson FROM routes r JOIN diaries d ON d.id = r.diary_id
       WHERE r.diary_id = ? AND d.published = 1 ORDER BY r.id DESC LIMIT 1`
    )
    .get(req.params.id);
  if (!row || !row.geojson) return res.status(404).json({ error: "No route" });
  res.type("application/geo+json").send(row.geojson);
});

// Legacy v1 links
router.get("/place/:slug", (req, res) => res.redirect(301, `/diary/${req.params.slug}`));

/* ---------- guide directory ---------- */
router.get("/guides", (req, res) => {
  const guides = db
    .prepare(
      `SELECT u.id, u.name, u.avatar, gp.*,
         (SELECT COUNT(*) FROM diaries d WHERE d.user_id = u.id AND d.published = 1) AS diary_count
       FROM users u JOIN guide_profiles gp ON gp.user_id = u.id
       WHERE u.role = 'guide' ORDER BY gp.verified DESC, diary_count DESC, u.name`
    )
    .all();
  res.render("guides", { guides });
});

router.get("/guides/:id", (req, res) => {
  const guide = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.avatar, u.created_at AS joined, gp.*
       FROM users u JOIN guide_profiles gp ON gp.user_id = u.id
       WHERE u.id = ? AND u.role = 'guide'`
    )
    .get(req.params.id);
  if (!guide) return res.status(404).render("404");

  const diaries = db
    .prepare(`${DIARY_SELECT} WHERE d.user_id = ? AND d.published = 1 ORDER BY d.created_at DESC`)
    .all(guide.id);
  const stats = {
    diaries: diaries.length,
    routes: db.prepare("SELECT COUNT(*) AS c FROM routes r JOIN diaries d ON d.id=r.diary_id WHERE d.user_id = ?").get(guide.id).c,
    photos: db.prepare("SELECT COUNT(*) AS c FROM photos p JOIN diaries d ON d.id=p.diary_id WHERE d.user_id = ?").get(guide.id).c
  };
  const availability = db
    .prepare("SELECT * FROM availability_ranges WHERE user_id = ? AND end_date >= date('now') ORDER BY start_date LIMIT 10")
    .all(guide.id);
  res.render("guide-profile", { guide, diaries, stats, availability });
});

/* ---------- local contributors ---------- */
router.get("/locals", (req, res) => {
  const locals = db
    .prepare(
      `SELECT u.id, u.name, u.avatar, lp.*,
         (SELECT COUNT(*) FROM diaries d WHERE d.user_id = u.id AND d.published = 1) AS diary_count
       FROM users u JOIN local_profiles lp ON lp.user_id = u.id
       WHERE u.role = 'local' ORDER BY diary_count DESC, u.name`
    )
    .all();
  res.render("locals", { locals });
});

router.get("/locals/:id", (req, res) => {
  const local = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.avatar, u.created_at AS joined, lp.*
       FROM users u JOIN local_profiles lp ON lp.user_id = u.id
       WHERE u.id = ? AND u.role = 'local'`
    )
    .get(req.params.id);
  if (!local) return res.status(404).render("404");
  const diaries = db
    .prepare(`${DIARY_SELECT} WHERE d.user_id = ? AND d.published = 1 ORDER BY d.created_at DESC`)
    .all(local.id);
  res.render("local-profile", { local, diaries });
});

/* ---------- booking request ---------- */
router.post("/book/:diaryId", (req, res) => {
  const diary = db
    .prepare("SELECT d.*, u.role AS author_role FROM diaries d JOIN users u ON u.id=d.user_id WHERE d.id = ? AND d.published = 1")
    .get(req.params.diaryId);
  if (!diary || diary.author_role !== "guide") return res.status(404).render("404");

  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim();
  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    req.session.flash = { type: "error", text: "Please provide your name and a valid email." };
    return res.redirect(`/diary/${diary.slug}#contact-author`);
  }
  db.prepare(
    `INSERT INTO booking_requests (guide_id, diary_id, name, email, phone, preferred_date, group_size, message)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    diary.user_id, diary.id, name, email,
    String(req.body.phone || "").trim(),
    String(req.body.preferred_date || "").trim(),
    Math.max(1, parseInt(req.body.group_size, 10) || 1),
    String(req.body.message || "").trim()
  );
  req.session.flash = { type: "success", text: "Booking request sent! The guide will contact you soon." };
  res.redirect(`/diary/${diary.slug}#contact-author`);
});

/* ---------- newsletter ---------- */
router.post("/subscribe", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    req.session.flash = { type: "error", text: "Please enter a valid email address." };
    return res.redirect((req.get("Referer") || "/") + "#contact");
  }
  try {
    db.prepare("INSERT INTO subscribers (email) VALUES (?)").run(email);
    req.session.flash = { type: "success", text: "Thanks for subscribing!" };
  } catch (e) {
    req.session.flash = { type: "success", text: "You are already subscribed — thank you!" };
  }
  res.redirect((req.get("Referer") || "/") + "#contact");
});

module.exports = router;
