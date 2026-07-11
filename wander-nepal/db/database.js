"use strict";
const path = require("path");
const fs = require("fs");
const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");

// Override with DATA_DIR env var, e.g. to point at a persistent disk in production
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "wander.db"));
try {
  db.exec("PRAGMA journal_mode = WAL;"); // best performance; not supported on some network filesystems
} catch (e) {
  db.exec("PRAGMA journal_mode = DELETE;");
}
db.exec("PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS places (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  location TEXT NOT NULL,
  category TEXT DEFAULT 'Travel',
  read_time TEXT DEFAULT '5 min read',
  excerpt TEXT DEFAULT '',
  story TEXT DEFAULT '',
  cover_image TEXT DEFAULT '',
  best_season TEXT DEFAULT '',
  travel_type TEXT DEFAULT '',
  map_url TEXT DEFAULT '',
  youtube_url TEXT DEFAULT '',
  featured INTEGER DEFAULT 0,
  published INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  caption TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
`);

/* ---------- helpers ---------- */
function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "") || "place";
}

function uniqueSlug(title, excludeId = null) {
  const base = slugify(title);
  let slug = base;
  let i = 2;
  const q = excludeId
    ? db.prepare("SELECT id FROM places WHERE slug = ? AND id != ?")
    : db.prepare("SELECT id FROM places WHERE slug = ?");
  while (excludeId ? q.get(slug, excludeId) : q.get(slug)) {
    slug = `${base}-${i++}`;
  }
  return slug;
}

/* ---------- seed ---------- */
function seed() {
  const adminCount = db.prepare("SELECT COUNT(*) AS c FROM admins").get().c;
  if (adminCount === 0) {
    const username = process.env.ADMIN_USERNAME || "admin";
    const password = process.env.ADMIN_PASSWORD || "admin123";
    db.prepare("INSERT INTO admins (username, password_hash) VALUES (?, ?)").run(
      username,
      bcrypt.hashSync(password, 10)
    );
    console.log(`Seeded admin user "${username}" (change the password!).`);
  }

  const placeCount = db.prepare("SELECT COUNT(*) AS c FROM places").get().c;
  if (placeCount === 0) {
    const insertPlace = db.prepare(`
      INSERT INTO places (title, slug, location, category, read_time, excerpt, story,
        cover_image, best_season, travel_type, map_url, youtube_url, featured, published)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`);
    const insertPhoto = db.prepare(
      "INSERT INTO photos (place_id, url, caption, sort_order) VALUES (?, ?, ?, ?)"
    );

    const rani = insertPlace.run(
      "Rani Mahal, where history meets the river", "rani-mahal",
      "Palpa, Nepal", "Heritage", "5 min read",
      "Architecture, history and a peaceful road leading down to the Kali Gandaki.",
      "Hidden beside the Kali Gandaki, Rani Mahal is one of Nepal's most atmospheric historical destinations. The road is quiet, the setting is dramatic and the palace carries a story that makes the visit memorable.\n\nBuilt in 1893 by General Khadga Shamsher Rana in memory of his beloved wife Tej Kumari, the palace is often called the 'Taj Mahal of Nepal'. The walk down from Tansen takes you through forest trails and small settlements before the white facade appears above the river.\n\nGo early in the morning for the best light, carry water for the climb back up, and give yourself time to simply sit by the river.",
      "https://images.unsplash.com/photo-1518005020951-eccb494ad742?auto=format&fit=crop&w=1200&q=85",
      "October to April", "History & Road Trip",
      "https://maps.google.com/?q=Rani+Mahal+Palpa+Nepal",
      "https://www.youtube.com/watch?v=Scxs7L0vhZ4", 1
    ).lastInsertRowid;

    const manang = insertPlace.run(
      "Silence above the clouds", "silence-above-the-clouds",
      "Manang, Nepal", "Mountain", "6 min read",
      "A slow journey through stone villages, high trails and cold Himalayan mornings.",
      "The road to Manang climbs through gorges and pine forest until the valley suddenly opens and the peaks of Annapurna fill the sky.\n\nMornings here are cold and impossibly clear. Stone houses hold together against the wind, prayer flags snap over the rooftops, and yaks graze on slopes that seem to lean into the clouds.\n\nAcclimatise properly, walk slowly, and let the valley set the pace.",
      "https://images.unsplash.com/photo-1592545876359-05f6a6351328?auto=format&fit=crop&w=1200&q=85",
      "March to May, October to November", "Trekking",
      "https://maps.google.com/?q=Manang+Nepal",
      "", 0
    ).lastInsertRowid;

    const ktm = insertPlace.run(
      "Morning light in the old city", "morning-light-in-the-old-city",
      "Kathmandu, Nepal", "Culture", "4 min read",
      "Courtyards, bells, warm tea and quiet details from a city waking up.",
      "Kathmandu before seven in the morning is a different city. Shutters are still down, bells ring from hidden courtyards, and the smell of incense and fresh sel roti drifts through the lanes.\n\nWander without a map: every courtyard between Asan and Durbar Square hides a shrine, a well, or a conversation.\n\nEnd the walk with milk tea at a hole-in-the-wall shop and watch the city come fully awake.",
      "https://images.unsplash.com/photo-1548013146-72479768bada?auto=format&fit=crop&w=1200&q=85",
      "September to April", "City & Culture",
      "https://maps.google.com/?q=Kathmandu+Durbar+Square",
      "", 0
    ).lastInsertRowid;

    const galleryPhotos = [
      [rani, "https://images.unsplash.com/photo-1499696010180-025ef6e1a8f9?auto=format&fit=crop&w=1200&q=85", "The first view after the road opened into the valley.", 1],
      [rani, "https://images.unsplash.com/photo-1517021897933-0e0319cfbc28?auto=format&fit=crop&w=800&q=85", "A quiet trail beneath the trees.", 2],
      [rani, "https://images.unsplash.com/photo-1486911278844-a81c5267e227?auto=format&fit=crop&w=800&q=85", "The long road between villages.", 3],
      [manang, "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=800&q=85", "Late afternoon light on the mountain.", 1],
      [manang, "https://images.unsplash.com/photo-1544735716-392fe2489ffa?auto=format&fit=crop&w=1200&q=85", "Peaks above the morning mist.", 2],
      [ktm, "https://images.unsplash.com/photo-1582650625119-3a31f8fa2699?auto=format&fit=crop&w=800&q=85", "Local architecture and everyday history.", 1]
    ];
    for (const p of galleryPhotos) insertPhoto.run(...p);
    console.log("Seeded 3 sample places with photos.");
  }
}
seed();

module.exports = { db, slugify, uniqueSlug };
