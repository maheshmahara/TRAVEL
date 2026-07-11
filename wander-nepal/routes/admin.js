"use strict";
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const express = require("express");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const { db, uniqueSlug } = require("../db/database");
const { requireAuth } = require("../middleware/auth");

const router = express.Router();

/* ---------- photo upload config ---------- */
const UPLOAD_DIR = path.join(__dirname, "..", "public", "uploads");
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB
  fileFilter: (req, file, cb) => {
    const ok = /^image\/(jpeg|png|webp|gif|avif)$/.test(file.mimetype);
    cb(ok ? null : new Error("Only image files are allowed (jpg, png, webp, gif, avif)."), ok);
  }
});

function flash(req, type, text) {
  req.session.flash = { type, text };
}

function removeUploadedFile(url) {
  if (!url || !url.startsWith("/uploads/")) return;
  try {
    const f = path.join(UPLOAD_DIR, path.basename(url));
    if (fs.existsSync(f)) fs.unlinkSync(f);
  } catch (e) {
    console.warn("Could not remove file:", e.message);
  }
}

/* ---------- auth ---------- */
router.get("/login", (req, res) => {
  if (req.session.adminId) return res.redirect("/admin");
  res.render("admin/login");
});

router.post("/login", (req, res) => {
  const { username, password } = req.body;
  const admin = db.prepare("SELECT * FROM admins WHERE username = ?").get(String(username || "").trim());
  if (admin && bcrypt.compareSync(String(password || ""), admin.password_hash)) {
    req.session.adminId = admin.id;
    req.session.adminName = admin.username;
    return res.redirect("/admin");
  }
  flash(req, "error", "Invalid username or password.");
  res.redirect("/admin/login");
});

router.get("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});

/* ---------- change password ---------- */
router.post("/password", requireAuth, (req, res) => {
  const { current_password, new_password } = req.body;
  const admin = db.prepare("SELECT * FROM admins WHERE id = ?").get(req.session.adminId);
  if (!admin || !bcrypt.compareSync(String(current_password || ""), admin.password_hash)) {
    flash(req, "error", "Current password is incorrect.");
    return res.redirect("/admin");
  }
  if (String(new_password || "").length < 8) {
    flash(req, "error", "New password must be at least 8 characters.");
    return res.redirect("/admin");
  }
  db.prepare("UPDATE admins SET password_hash = ? WHERE id = ?").run(
    bcrypt.hashSync(new_password, 10), admin.id
  );
  flash(req, "success", "Password updated.");
  res.redirect("/admin");
});

/* ---------- dashboard ---------- */
router.get("/", requireAuth, (req, res) => {
  const places = db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM photos ph WHERE ph.place_id = p.id) AS photo_count
       FROM places p ORDER BY p.created_at DESC`
    )
    .all();
  const stats = {
    places: places.length,
    photos: db.prepare("SELECT COUNT(*) AS c FROM photos").get().c,
    subscribers: db.prepare("SELECT COUNT(*) AS c FROM subscribers").get().c
  };
  res.render("admin/dashboard", { places, stats });
});

/* ---------- places CRUD ---------- */
function placeFromBody(body) {
  return {
    title: String(body.title || "").trim(),
    location: String(body.location || "").trim(),
    category: String(body.category || "Travel").trim(),
    read_time: String(body.read_time || "5 min read").trim(),
    excerpt: String(body.excerpt || "").trim(),
    story: String(body.story || "").trim(),
    cover_image: String(body.cover_image || "").trim(),
    best_season: String(body.best_season || "").trim(),
    travel_type: String(body.travel_type || "").trim(),
    map_url: String(body.map_url || "").trim(),
    youtube_url: String(body.youtube_url || "").trim(),
    featured: body.featured ? 1 : 0,
    published: body.published ? 1 : 0
  };
}

router.get("/places/new", requireAuth, (req, res) => {
  res.render("admin/place-form", { place: null });
});

router.post("/places/new", requireAuth, upload.single("cover_upload"), (req, res) => {
  const p = placeFromBody(req.body);
  if (!p.title || !p.location) {
    flash(req, "error", "Title and location are required.");
    return res.redirect("/admin/places/new");
  }
  if (req.file) p.cover_image = `/uploads/${req.file.filename}`;
  const slug = uniqueSlug(p.title);
  const result = db
    .prepare(
      `INSERT INTO places (title, slug, location, category, read_time, excerpt, story,
         cover_image, best_season, travel_type, map_url, youtube_url, featured, published)
       VALUES (@title, @slug, @location, @category, @read_time, @excerpt, @story,
         @cover_image, @best_season, @travel_type, @map_url, @youtube_url, @featured, @published)`
    )
    .run({ ...p, slug });
  flash(req, "success", "Place created. Now add some photos!");
  res.redirect(`/admin/places/${result.lastInsertRowid}/photos`);
});

router.get("/places/:id/edit", requireAuth, (req, res) => {
  const place = db.prepare("SELECT * FROM places WHERE id = ?").get(req.params.id);
  if (!place) return res.status(404).render("404");
  res.render("admin/place-form", { place });
});

router.post("/places/:id/edit", requireAuth, upload.single("cover_upload"), (req, res) => {
  const place = db.prepare("SELECT * FROM places WHERE id = ?").get(req.params.id);
  if (!place) return res.status(404).render("404");
  const p = placeFromBody(req.body);
  if (!p.title || !p.location) {
    flash(req, "error", "Title and location are required.");
    return res.redirect(`/admin/places/${place.id}/edit`);
  }
  if (req.file) p.cover_image = `/uploads/${req.file.filename}`;
  const slug = p.title !== place.title ? uniqueSlug(p.title, place.id) : place.slug;
  db.prepare(
    `UPDATE places SET title=@title, slug=@slug, location=@location, category=@category,
       read_time=@read_time, excerpt=@excerpt, story=@story, cover_image=@cover_image,
       best_season=@best_season, travel_type=@travel_type, map_url=@map_url,
       youtube_url=@youtube_url, featured=@featured, published=@published,
       updated_at=datetime('now')
     WHERE id=@id`
  ).run({ ...p, slug, id: place.id });
  flash(req, "success", "Place updated.");
  res.redirect("/admin");
});

router.post("/places/:id/delete", requireAuth, (req, res) => {
  const photos = db.prepare("SELECT url FROM photos WHERE place_id = ?").all(req.params.id);
  db.prepare("DELETE FROM places WHERE id = ?").run(req.params.id);
  // Remove uploaded files from disk (external URLs are skipped)
  for (const ph of photos) removeUploadedFile(ph.url);
  flash(req, "success", "Place deleted.");
  res.redirect("/admin");
});

/* ---------- photo management ---------- */
router.get("/places/:id/photos", requireAuth, (req, res) => {
  const place = db.prepare("SELECT * FROM places WHERE id = ?").get(req.params.id);
  if (!place) return res.status(404).render("404");
  const photos = db
    .prepare("SELECT * FROM photos WHERE place_id = ? ORDER BY sort_order, id")
    .all(place.id);
  res.render("admin/photos", { place, photos });
});

router.post("/places/:id/photos", requireAuth, upload.array("photos", 20), (req, res) => {
  const place = db.prepare("SELECT * FROM places WHERE id = ?").get(req.params.id);
  if (!place) return res.status(404).render("404");
  const insert = db.prepare(
    "INSERT INTO photos (place_id, url, caption, sort_order) VALUES (?, ?, ?, ?)"
  );
  const maxOrder =
    db.prepare("SELECT COALESCE(MAX(sort_order), 0) AS m FROM photos WHERE place_id = ?").get(place.id).m;

  let added = 0;
  for (const [i, file] of (req.files || []).entries()) {
    insert.run(place.id, `/uploads/${file.filename}`, String(req.body.caption || "").trim(), maxOrder + i + 1);
    added++;
  }
  // Also allow adding a photo by external URL
  const extUrl = String(req.body.photo_url || "").trim();
  if (/^https?:\/\//.test(extUrl)) {
    insert.run(place.id, extUrl, String(req.body.caption || "").trim(), maxOrder + added + 1);
    added++;
  }
  flash(req, added ? "success" : "error", added ? `${added} photo(s) added.` : "No photos were added.");
  res.redirect(`/admin/places/${place.id}/photos`);
});

router.post("/photos/:photoId/caption", requireAuth, (req, res) => {
  const photo = db.prepare("SELECT * FROM photos WHERE id = ?").get(req.params.photoId);
  if (!photo) return res.status(404).render("404");
  db.prepare("UPDATE photos SET caption = ? WHERE id = ?").run(
    String(req.body.caption || "").trim(), photo.id
  );
  flash(req, "success", "Caption saved.");
  res.redirect(`/admin/places/${photo.place_id}/photos`);
});

router.post("/photos/:photoId/delete", requireAuth, (req, res) => {
  const photo = db.prepare("SELECT * FROM photos WHERE id = ?").get(req.params.photoId);
  if (!photo) return res.status(404).render("404");
  db.prepare("DELETE FROM photos WHERE id = ?").run(photo.id);
  removeUploadedFile(photo.url);
  flash(req, "success", "Photo deleted.");
  res.redirect(`/admin/places/${photo.place_id}/photos`);
});

/* ---------- subscribers ---------- */
router.get("/subscribers", requireAuth, (req, res) => {
  const subscribers = db.prepare("SELECT * FROM subscribers ORDER BY created_at DESC").all();
  res.render("admin/subscribers", { subscribers });
});

router.get("/subscribers.csv", requireAuth, (req, res) => {
  const rows = db.prepare("SELECT email, created_at FROM subscribers ORDER BY created_at").all();
  const csv = "email,subscribed_at\n" + rows.map(r => `${r.email},${r.created_at}`).join("\n");
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=subscribers.csv");
  res.send(csv);
});

router.post("/subscribers/:id/delete", requireAuth, (req, res) => {
  db.prepare("DELETE FROM subscribers WHERE id = ?").run(req.params.id);
  flash(req, "success", "Subscriber removed.");
  res.redirect("/admin/subscribers");
});

/* ---------- multer / misc error handler for admin ---------- */
router.use((err, req, res, next) => {
  console.error(err);
  flash(req, "error", err.message || "Upload failed.");
  res.redirect(req.get("Referer") || "/admin");
});

module.exports = router;
