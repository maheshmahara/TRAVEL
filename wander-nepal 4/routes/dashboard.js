"use strict";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const exifr = require("exifr");
const { db, uniqueSlug } = require("../db/database");
const { requireLogin, requireCreator } = require("../middleware/auth");
const { parseRouteFile, locateByTime } = require("../lib/geo");

const router = express.Router();

/* ---------- uploads ---------- */
const UPLOAD_DIR = path.join(__dirname, "..", "public", "uploads");
const ROUTE_DIR = path.join(UPLOAD_DIR, "routes");
for (const d of [UPLOAD_DIR, ROUTE_DIR]) if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });

const imageStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) =>
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${path.extname(file.originalname).toLowerCase()}`)
});
const uploadImage = multer({
  storage: imageStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype);
    cb(ok ? null : new Error("Only image files are allowed."), ok);
  }
});
const uploadRoute = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(gpx|kml|kmz)$/i.test(file.originalname);
    cb(ok ? null : new Error("Please upload a GPX, KML or KMZ file."), ok);
  }
});

function flash(req, type, text) {
  req.session.flash = { type, text };
}

function ownDiary(req) {
  const diary = db.prepare("SELECT * FROM diaries WHERE id = ?").get(req.params.id);
  if (!diary) return null;
  if (diary.user_id !== req.user.id && req.user.role !== "admin") return null;
  return diary;
}

function removeUploadedFile(url) {
  if (!url || !url.startsWith("/uploads/")) return;
  try {
    const f = path.join(path.join(__dirname, "..", "public"), url.replace(/^\//, ""));
    if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch (e) {
    console.warn("Could not remove file:", e.message);
  }
}

/* ---------- overview ---------- */
router.get("/", requireLogin, (req, res) => {
  if (req.user.role === "visitor") return res.render("dashboard/visitor");
  const diaries = db
    .prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM photos p WHERE p.diary_id=d.id) AS photo_count,
        (SELECT COUNT(*) FROM routes r WHERE r.diary_id=d.id) AS route_count
       FROM diaries d WHERE d.user_id = ? ORDER BY d.created_at DESC`
    )
    .all(req.user.id);
  const stats = {
    diaries: diaries.length,
    photos: db.prepare("SELECT COUNT(*) AS c FROM photos p JOIN diaries d ON d.id=p.diary_id WHERE d.user_id = ?").get(req.user.id).c,
    routes: db.prepare("SELECT COUNT(*) AS c FROM routes r JOIN diaries d ON d.id=r.diary_id WHERE d.user_id = ?").get(req.user.id).c,
    bookings: req.user.role === "guide"
      ? db.prepare("SELECT COUNT(*) AS c FROM booking_requests WHERE guide_id = ? AND status='pending'").get(req.user.id).c
      : 0
  };
  res.render("dashboard/home", { diaries, stats });
});

/* ---------- profile ---------- */
router.get("/profile", requireLogin, (req, res) => {
  let profile = null;
  if (req.user.role === "guide") {
    profile = db.prepare("SELECT * FROM guide_profiles WHERE user_id = ?").get(req.user.id);
  } else if (req.user.role === "local") {
    profile = db.prepare("SELECT * FROM local_profiles WHERE user_id = ?").get(req.user.id);
  }
  res.render("dashboard/profile", { profile });
});

router.post("/profile", requireLogin, uploadImage.single("avatar"), (req, res) => {
  const name = String(req.body.name || "").trim();
  if (name) db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, req.user.id);
  if (req.file) {
    db.prepare("UPDATE users SET avatar = ? WHERE id = ?").run(`/uploads/${req.file.filename}`, req.user.id);
  }
  const b = req.body;
  if (req.user.role === "guide") {
    db.prepare(
      `UPDATE guide_profiles SET license_number=?, years_experience=?, languages=?, specialties=?,
         region=?, bio=?, phone=?, whatsapp=?, email_public=?, facebook=?, instagram=?, youtube=?, price_per_day=?
       WHERE user_id=?`
    ).run(
      String(b.license_number || "").trim(), parseInt(b.years_experience, 10) || 0,
      String(b.languages || "").trim(), String(b.specialties || "").trim(),
      String(b.region || "").trim(), String(b.bio || "").trim(),
      String(b.phone || "").trim(), String(b.whatsapp || "").trim(),
      String(b.email_public || "").trim(), String(b.facebook || "").trim(),
      String(b.instagram || "").trim(), String(b.youtube || "").trim(),
      parseFloat(b.price_per_day) || 0, req.user.id
    );
  } else if (req.user.role === "local") {
    db.prepare(
      `UPDATE local_profiles SET location=?, bio=?, interests=?, phone=?, whatsapp=?, email_public=? WHERE user_id=?`
    ).run(
      String(b.location || "").trim(), String(b.bio || "").trim(),
      String(b.interests || "").trim(), String(b.phone || "").trim(),
      String(b.whatsapp || "").trim(), String(b.email_public || "").trim(), req.user.id
    );
  }
  flash(req, "success", "Profile updated.");
  res.redirect("/dashboard/profile");
});

/* ---------- diary wizard: step 1 (basic info) ---------- */
router.get("/diaries/new", requireCreator, (req, res) => {
  res.render("dashboard/diary-form", { diary: null, step: 1 });
});

router.post("/diaries/new", requireCreator, uploadImage.single("cover_upload"), (req, res) => {
  const b = req.body;
  const title = String(b.title || "").trim();
  if (!title) {
    flash(req, "error", "Title is required.");
    return res.redirect("/dashboard/diaries/new");
  }
  const cover = req.file ? `/uploads/${req.file.filename}` : String(b.cover_image || "").trim();
  const id = db.prepare(
    `INSERT INTO diaries (user_id, title, slug, excerpt, story, region, difficulty, duration_days,
       best_season, youtube_url, cover_image, published)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(
    req.user.id, title, uniqueSlug(title),
    String(b.excerpt || "").trim(), String(b.story || "").trim(),
    String(b.region || "").trim(),
    ["Easy", "Moderate", "Hard", "Extreme"].includes(b.difficulty) ? b.difficulty : "Moderate",
    parseInt(b.duration_days, 10) || 0,
    String(b.best_season || "").trim(), String(b.youtube_url || "").trim(), cover
  ).lastInsertRowid;
  flash(req, "success", "Step 1 saved. Now upload your route (or skip).");
  res.redirect(`/dashboard/diaries/${id}/route`);
});

/* edit basic info */
router.get("/diaries/:id/edit", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  res.render("dashboard/diary-form", { diary, step: 1 });
});

router.post("/diaries/:id/edit", requireCreator, uploadImage.single("cover_upload"), (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const b = req.body;
  const title = String(b.title || "").trim() || diary.title;
  const cover = req.file ? `/uploads/${req.file.filename}` : String(b.cover_image || "").trim();
  db.prepare(
    `UPDATE diaries SET title=?, slug=?, excerpt=?, story=?, region=?, difficulty=?, duration_days=?,
       best_season=?, youtube_url=?, cover_image=?, updated_at=datetime('now') WHERE id=?`
  ).run(
    title, title !== diary.title ? uniqueSlug(title, diary.id) : diary.slug,
    String(b.excerpt || "").trim(), String(b.story || "").trim(),
    String(b.region || "").trim(),
    ["Easy", "Moderate", "Hard", "Extreme"].includes(b.difficulty) ? b.difficulty : diary.difficulty,
    parseInt(b.duration_days, 10) || 0,
    String(b.best_season || "").trim(), String(b.youtube_url || "").trim(), cover, diary.id
  );
  flash(req, "success", "Diary updated.");
  res.redirect(`/dashboard/diaries/${diary.id}/route`);
});

/* ---------- step 2: route upload ---------- */
router.get("/diaries/:id/route", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const route = db.prepare("SELECT id, original_name, format, distance_km, elev_min, elev_max, elev_gain, has_times FROM routes WHERE diary_id = ? ORDER BY id DESC LIMIT 1").get(diary.id);
  res.render("dashboard/diary-route", { diary, route, step: 2 });
});

router.post("/diaries/:id/route", requireCreator, uploadRoute.single("route_file"), (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  if (!req.file) {
    flash(req, "error", "Please choose a GPX, KML or KMZ file.");
    return res.redirect(`/dashboard/diaries/${diary.id}/route`);
  }
  let parsed;
  try {
    parsed = parseRouteFile(req.file.buffer, req.file.originalname);
  } catch (e) {
    flash(req, "error", `Could not read the route: ${e.message}`);
    return res.redirect(`/dashboard/diaries/${diary.id}/route`);
  }
  // keep the original file for future offline downloads
  const storedName = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${req.file.originalname.replace(/[^\w.\-]/g, "_")}`;
  try { fs.writeFileSync(path.join(ROUTE_DIR, storedName), req.file.buffer); } catch (e) { /* non-fatal */ }

  db.prepare("DELETE FROM routes WHERE diary_id = ?").run(diary.id); // one active route per diary
  db.prepare(
    `INSERT INTO routes (diary_id, original_name, stored_path, format, geojson, distance_km, elev_min, elev_max, elev_gain, has_times)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    diary.id, req.file.originalname, `/uploads/routes/${storedName}`, parsed.format,
    JSON.stringify(parsed.geojson), parsed.stats.distance_km, parsed.stats.elev_min,
    parsed.stats.elev_max, parsed.stats.elev_gain, parsed.stats.has_times
  );
  db.prepare(
    "UPDATE diaries SET distance_km=?, elevation_max=?, elevation_gain=?, updated_at=datetime('now') WHERE id=?"
  ).run(parsed.stats.distance_km, parsed.stats.elev_max, parsed.stats.elev_gain, diary.id);

  flash(req, "success",
    `Route imported: ${parsed.stats.distance_km} km, high point ${parsed.stats.elev_max} m. Now add photos.`);
  res.redirect(`/dashboard/diaries/${diary.id}/photos`);
});

/* ---------- step 3: photos ---------- */
router.get("/diaries/:id/photos", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const photos = db.prepare("SELECT * FROM photos WHERE diary_id = ? ORDER BY sort_order, id").all(diary.id);
  const route = db.prepare("SELECT id FROM routes WHERE diary_id = ? LIMIT 1").get(diary.id);
  res.render("dashboard/diary-photos", { diary, photos, hasRoute: Boolean(route), step: 3 });
});

router.post("/diaries/:id/photos", requireCreator, uploadImage.array("photos", 20), async (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const routeRow = db.prepare("SELECT id, geojson FROM routes WHERE diary_id = ? ORDER BY id DESC LIMIT 1").get(diary.id);
  const geojson = routeRow ? JSON.parse(routeRow.geojson || "null") : null;
  const maxOrder = db.prepare("SELECT COALESCE(MAX(sort_order),0) AS m FROM photos WHERE diary_id=?").get(diary.id).m;
  const insert = db.prepare(
    `INSERT INTO photos (diary_id, route_id, url, caption, lat, lng, taken_at, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );

  let added = 0, placed = 0;
  for (const [i, file] of (req.files || []).entries()) {
    let lat = null, lng = null, takenAt = "";
    try {
      const meta = await exifr.parse(file.path, { gps: true, pick: ["DateTimeOriginal", "latitude", "longitude"] });
      if (meta) {
        if (Number.isFinite(meta.latitude) && Number.isFinite(meta.longitude)) {
          lat = meta.latitude; lng = meta.longitude; // 1) GPS metadata
        }
        if (meta.DateTimeOriginal) {
          takenAt = new Date(meta.DateTimeOriginal).toISOString();
          if (lat === null && geojson) {
            const loc = locateByTime(geojson, takenAt); // 2) timestamp matching
            if (loc) { lat = loc.lat; lng = loc.lng; }
          }
        }
      }
    } catch (e) { /* EXIF is best-effort */ }
    if (lat !== null) placed++;
    insert.run(diary.id, routeRow ? routeRow.id : null, `/uploads/${file.filename}`,
      String(req.body.caption || "").trim(), lat, lng, takenAt, maxOrder + i + 1);
    added++;
  }
  const extUrl = String(req.body.photo_url || "").trim();
  if (/^https?:\/\//.test(extUrl)) {
    insert.run(diary.id, routeRow ? routeRow.id : null, extUrl,
      String(req.body.caption || "").trim(), null, null, "", maxOrder + added + 1);
    added++;
  }
  flash(req, added ? "success" : "error",
    added ? `${added} photo(s) added${placed ? `, ${placed} placed on the map automatically` : ""}. You can adjust positions below.` : "No photos were added.");
  res.redirect(`/dashboard/diaries/${diary.id}/photos`);
});

router.post("/photos/:photoId", requireCreator, (req, res) => {
  const photo = db
    .prepare(`SELECT p.*, d.user_id FROM photos p JOIN diaries d ON d.id=p.diary_id WHERE p.id = ?`)
    .get(req.params.photoId);
  if (!photo || (photo.user_id !== req.user.id && req.user.role !== "admin")) return res.status(404).render("404");
  if (req.body.action === "delete") {
    db.prepare("DELETE FROM photos WHERE id = ?").run(photo.id);
    removeUploadedFile(photo.url);
    flash(req, "success", "Photo deleted.");
  } else {
    const lat = parseFloat(req.body.lat);
    const lng = parseFloat(req.body.lng);
    db.prepare("UPDATE photos SET caption = ?, lat = ?, lng = ? WHERE id = ?").run(
      String(req.body.caption || "").trim(),
      Number.isFinite(lat) ? lat : null,
      Number.isFinite(lng) ? lng : null,
      photo.id
    );
    flash(req, "success", "Photo updated.");
  }
  res.redirect(`/dashboard/diaries/${photo.diary_id}/photos`);
});

/* ---------- step 4: guide details + publish ---------- */
router.get("/diaries/:id/details", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const itinerary = db.prepare("SELECT * FROM itineraries WHERE diary_id = ? ORDER BY day_number").all(diary.id);
  res.render("dashboard/diary-details", { diary, itinerary, step: 4 });
});

router.post("/diaries/:id/details", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const b = req.body;
  const isGuide = req.user.role === "guide";

  if (isGuide) {
    db.prepare(
      `UPDATE diaries SET price=?, max_group_size=?, duration_days=?, availability_note=?, updated_at=datetime('now') WHERE id=?`
    ).run(
      parseFloat(b.price) || 0,
      parseInt(b.max_group_size, 10) || 0,
      parseInt(b.duration_days, 10) || diary.duration_days,
      String(b.availability_note || "").trim(),
      diary.id
    );
    // itinerary: one line per day — "Title | description" or just text
    db.prepare("DELETE FROM itineraries WHERE diary_id = ?").run(diary.id);
    const lines = String(b.itinerary || "").split("\n").map((l) => l.trim()).filter(Boolean);
    const ins = db.prepare("INSERT INTO itineraries (diary_id, day_number, title, description) VALUES (?, ?, ?, ?)");
    lines.forEach((line, i) => {
      const sep = line.indexOf("|");
      const title = sep > -1 ? line.slice(0, sep).trim() : `Day ${i + 1}`;
      const desc = sep > -1 ? line.slice(sep + 1).trim() : line;
      ins.run(diary.id, i + 1, title, desc);
    });
  }

  const publish = b.published ? 1 : 0;
  db.prepare("UPDATE diaries SET published = ?, updated_at=datetime('now') WHERE id = ?").run(publish, diary.id);
  flash(req, "success", publish ? "Your travel diary is live!" : "Saved as draft.");
  res.redirect("/dashboard");
});

/* ---------- delete diary ---------- */
router.post("/diaries/:id/delete", requireCreator, (req, res) => {
  const diary = ownDiary(req);
  if (!diary) return res.status(404).render("404");
  const photos = db.prepare("SELECT url FROM photos WHERE diary_id = ?").all(diary.id);
  const routes = db.prepare("SELECT stored_path FROM routes WHERE diary_id = ?").all(diary.id);
  db.prepare("DELETE FROM diaries WHERE id = ?").run(diary.id);
  for (const p of photos) removeUploadedFile(p.url);
  for (const r of routes) removeUploadedFile(r.stored_path);
  flash(req, "success", "Diary deleted.");
  res.redirect("/dashboard");
});

/* ---------- availability (guides) ---------- */
router.get("/availability", requireCreator, (req, res) => {
  const ranges = db
    .prepare("SELECT * FROM availability_ranges WHERE user_id = ? ORDER BY start_date")
    .all(req.user.id);
  res.render("dashboard/availability", { ranges });
});

router.post("/availability", requireCreator, (req, res) => {
  const start = String(req.body.start_date || "").trim();
  const end = String(req.body.end_date || "").trim() || start;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    flash(req, "error", "Please pick a start date.");
    return res.redirect("/dashboard/availability");
  }
  db.prepare("INSERT INTO availability_ranges (user_id, start_date, end_date, note) VALUES (?, ?, ?, ?)")
    .run(req.user.id, start, end < start ? start : end, String(req.body.note || "").trim());
  flash(req, "success", "Availability added.");
  res.redirect("/dashboard/availability");
});

router.post("/availability/:id/delete", requireCreator, (req, res) => {
  db.prepare("DELETE FROM availability_ranges WHERE id = ? AND user_id = ?").run(req.params.id, req.user.id);
  flash(req, "success", "Removed.");
  res.redirect("/dashboard/availability");
});

/* ---------- booking requests (guides) ---------- */
router.get("/bookings", requireCreator, (req, res) => {
  const bookings = db
    .prepare(
      `SELECT b.*, d.title AS diary_title, d.slug AS diary_slug
       FROM booking_requests b LEFT JOIN diaries d ON d.id = b.diary_id
       WHERE b.guide_id = ? ORDER BY b.created_at DESC`
    )
    .all(req.user.id);
  res.render("dashboard/bookings", { bookings });
});

router.post("/bookings/:id/status", requireCreator, (req, res) => {
  const status = ["accepted", "declined", "pending"].includes(req.body.status) ? req.body.status : "pending";
  db.prepare("UPDATE booking_requests SET status = ? WHERE id = ? AND guide_id = ?")
    .run(status, req.params.id, req.user.id);
  flash(req, "success", `Booking ${status}.`);
  res.redirect("/dashboard/bookings");
});

/* ---------- multer & misc errors ---------- */
router.use((err, req, res, next) => {
  console.error(err);
  flash(req, "error", err.message || "Something went wrong.");
  res.redirect(req.get("Referer") || "/dashboard");
});

module.exports = router;
