"use strict";
const express = require("express");
const { db } = require("../db/database");

const router = express.Router();

/* Homepage */
router.get("/", (req, res) => {
  const places = db
    .prepare("SELECT * FROM places WHERE published = 1 ORDER BY created_at DESC")
    .all();
  const featured =
    db.prepare("SELECT * FROM places WHERE published = 1 AND featured = 1 ORDER BY updated_at DESC LIMIT 1").get() ||
    places[0] ||
    null;

  let featuredPhotoCount = 0;
  let galleryPhotos = [];
  if (featured) {
    featuredPhotoCount = db
      .prepare("SELECT COUNT(*) AS c FROM photos WHERE place_id = ?")
      .get(featured.id).c;
  }
  galleryPhotos = db
    .prepare(
      `SELECT ph.*, pl.title AS place_title FROM photos ph
       JOIN places pl ON pl.id = ph.place_id
       WHERE pl.published = 1
       ORDER BY ph.created_at DESC LIMIT 5`
    )
    .all();

  res.render("index", { places, featured, featuredPhotoCount, galleryPhotos });
});

/* Place detail page */
router.get("/place/:slug", (req, res) => {
  const place = db
    .prepare("SELECT * FROM places WHERE slug = ? AND published = 1")
    .get(req.params.slug);
  if (!place) return res.status(404).render("404");

  const photos = db
    .prepare("SELECT * FROM photos WHERE place_id = ? ORDER BY sort_order, id")
    .all(place.id);

  const morePlaces = db
    .prepare("SELECT * FROM places WHERE published = 1 AND id != ? ORDER BY created_at DESC LIMIT 3")
    .all(place.id);

  // Convert a YouTube URL (watch / youtu.be / shorts) into an embed URL
  let embedUrl = null;
  if (place.youtube_url) {
    const m = place.youtube_url.match(
      /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,20})/
    );
    if (m) embedUrl = `https://www.youtube.com/embed/${m[1]}`;
  }

  res.render("place", { place, photos, morePlaces, embedUrl });
});

/* Newsletter subscribe */
router.post("/subscribe", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!valid) {
    req.session.flash = { type: "error", text: "Please enter a valid email address." };
    return res.redirect((req.get("Referer") || "/") + "#contact");
  }
  try {
    db.prepare("INSERT INTO subscribers (email) VALUES (?)").run(email);
    req.session.flash = { type: "success", text: "Thanks for subscribing! New stories are on the way." };
  } catch (e) {
    req.session.flash = { type: "success", text: "You are already subscribed — thank you!" };
  }
  res.redirect((req.get("Referer") || "/") + "#contact");
});

module.exports = router;
