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
  db.exec("PRAGMA journal_mode = WAL;"); // not supported on some network filesystems
} catch (e) {
  db.exec("PRAGMA journal_mode = DELETE;");
}
db.exec("PRAGMA foreign_keys = ON;");

/* ---------- v1 -> v2 migration guards (must run before CREATE TABLE) ---------- */
function tableColumns(name) {
  try {
    return db.prepare(`PRAGMA table_info(${name})`).all().map((c) => c.name);
  } catch (e) {
    return [];
  }
}
const photosCols = tableColumns("photos");
if (photosCols.includes("place_id")) {
  db.exec("ALTER TABLE photos RENAME TO photos_v1");
  console.log("Migration: renamed v1 photos table.");
}

/* ---------- schema ---------- */
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('visitor','guide','local','admin')),
  avatar TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS guide_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  license_number TEXT DEFAULT '',
  verified INTEGER DEFAULT 0,
  years_experience INTEGER DEFAULT 0,
  languages TEXT DEFAULT '',
  specialties TEXT DEFAULT '',
  region TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  whatsapp TEXT DEFAULT '',
  email_public TEXT DEFAULT '',
  facebook TEXT DEFAULT '',
  instagram TEXT DEFAULT '',
  youtube TEXT DEFAULT '',
  price_per_day REAL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS local_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  location TEXT DEFAULT '',
  bio TEXT DEFAULT '',
  interests TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  whatsapp TEXT DEFAULT '',
  email_public TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS diaries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  excerpt TEXT DEFAULT '',
  story TEXT DEFAULT '',
  region TEXT DEFAULT '',
  difficulty TEXT DEFAULT 'Moderate',
  duration_days INTEGER DEFAULT 0,
  distance_km REAL DEFAULT 0,
  elevation_max REAL DEFAULT 0,
  elevation_gain REAL DEFAULT 0,
  cover_image TEXT DEFAULT '',
  youtube_url TEXT DEFAULT '',
  best_season TEXT DEFAULT '',
  price REAL DEFAULT 0,
  max_group_size INTEGER DEFAULT 0,
  availability_note TEXT DEFAULT '',
  featured INTEGER DEFAULT 0,
  published INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  diary_id INTEGER NOT NULL REFERENCES diaries(id) ON DELETE CASCADE,
  original_name TEXT DEFAULT '',
  stored_path TEXT DEFAULT '',
  format TEXT DEFAULT '',
  geojson TEXT DEFAULT '',
  distance_km REAL DEFAULT 0,
  elev_min REAL DEFAULT 0,
  elev_max REAL DEFAULT 0,
  elev_gain REAL DEFAULT 0,
  has_times INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  diary_id INTEGER NOT NULL REFERENCES diaries(id) ON DELETE CASCADE,
  route_id INTEGER REFERENCES routes(id) ON DELETE SET NULL,
  url TEXT NOT NULL,
  caption TEXT DEFAULT '',
  lat REAL,
  lng REAL,
  taken_at TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS itineraries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  diary_id INTEGER NOT NULL REFERENCES diaries(id) ON DELETE CASCADE,
  day_number INTEGER NOT NULL,
  title TEXT DEFAULT '',
  description TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS booking_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  diary_id INTEGER REFERENCES diaries(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT DEFAULT '',
  preferred_date TEXT DEFAULT '',
  group_size INTEGER DEFAULT 1,
  message TEXT DEFAULT '',
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS availability_ranges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  note TEXT DEFAULT ''
);

-- future ready: comments & ratings
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  diary_id INTEGER NOT NULL REFERENCES diaries(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT DEFAULT '',
  body TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guide_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_diaries_user ON diaries(user_id);
CREATE INDEX IF NOT EXISTS idx_photos_diary ON photos(diary_id);
CREATE INDEX IF NOT EXISTS idx_routes_diary ON routes(diary_id);
CREATE INDEX IF NOT EXISTS idx_bookings_guide ON booking_requests(guide_id);
`);

/* ---------- helpers ---------- */
function slugify(text) {
  return (
    String(text).toLowerCase().trim()
      .replace(/[^a-z0-9\s-]/g, "")
      .replace(/[\s_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "story"
  );
}

function uniqueSlug(title, excludeId = null) {
  const base = slugify(title);
  let slug = base;
  let i = 2;
  const q = excludeId
    ? db.prepare("SELECT id FROM diaries WHERE slug = ? AND id != ?")
    : db.prepare("SELECT id FROM diaries WHERE slug = ?");
  while (excludeId ? q.get(slug, excludeId) : q.get(slug)) slug = `${base}-${i++}`;
  return slug;
}

/* ---------- seed + v1 data migration ---------- */
function seed() {
  // Admin account (kept from v1 — username becomes an email login)
  const adminCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='admin'").get().c;
  if (adminCount === 0) {
    // Reuse v1 admins table credentials if present
    let username = process.env.ADMIN_USERNAME || "admin";
    let hash = null;
    const adminsCols = tableColumns("admins");
    if (adminsCols.length) {
      const old = db.prepare("SELECT * FROM admins LIMIT 1").get();
      if (old) { username = old.username; hash = old.password_hash; }
    }
    if (!hash) hash = bcrypt.hashSync(process.env.ADMIN_PASSWORD || "admin123", 10);
    const email = process.env.ADMIN_EMAIL || `${username}@wander.local`;
    db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')")
      .run("Site Admin", email, hash);
    console.log(`Seeded admin user — log in with email "${email}".`);
  }

  const adminId = db.prepare("SELECT id FROM users WHERE role='admin' LIMIT 1").get().id;

  // Migrate v1 places -> diaries (owned by admin)
  const placesCols = tableColumns("places");
  const diaryCount = db.prepare("SELECT COUNT(*) AS c FROM diaries").get().c;
  if (placesCols.length && diaryCount === 0) {
    const places = db.prepare("SELECT * FROM places").all();
    const ins = db.prepare(
      `INSERT INTO diaries (user_id, title, slug, excerpt, story, region, difficulty,
         cover_image, youtube_url, best_season, featured, published, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'Moderate', ?, ?, ?, ?, ?, ?)`
    );
    const insPhoto = db.prepare(
      "INSERT INTO photos (diary_id, url, caption, sort_order) VALUES (?, ?, ?, ?)"
    );
    for (const p of places) {
      const newId = ins.run(
        adminId, p.title, p.slug, p.excerpt || "", p.story || "", p.location || "",
        p.cover_image || "", p.youtube_url || "", p.best_season || "",
        p.featured || 0, p.published, p.created_at
      ).lastInsertRowid;
      const v1PhotosCols = tableColumns("photos_v1");
      if (v1PhotosCols.length) {
        const old = db.prepare("SELECT * FROM photos_v1 WHERE place_id = ?").all(p.id);
        for (const ph of old) insPhoto.run(newId, ph.url, ph.caption || "", ph.sort_order || 0);
      }
    }
    console.log(`Migration: converted ${places.length} v1 place(s) into diaries.`);
  }

  // Demo guide + local contributor (only on a completely fresh install)
  const userCount = db.prepare("SELECT COUNT(*) AS c FROM users").get().c;
  if (userCount === 1 && diaryCount === 0 && !placesCols.length) {
    const guideId = db
      .prepare("INSERT INTO users (name, email, password_hash, role, avatar) VALUES (?, ?, ?, 'guide', ?)")
      .run("Pemba Sherpa", "pemba@example.com", bcrypt.hashSync("guide1234", 10),
        "https://images.unsplash.com/photo-1544723795-3fb6469f5b39?auto=format&fit=crop&w=400&q=80").lastInsertRowid;
    db.prepare(
      `INSERT INTO guide_profiles (user_id, license_number, verified, years_experience, languages,
         specialties, region, bio, phone, whatsapp, email_public, price_per_day)
       VALUES (?, 'TRG-2071-1234', 1, 12, 'Nepali, English, Hindi',
         'High-altitude trekking, Annapurna, Manaslu', 'Annapurna Region',
         'Licensed trekking guide with 12 years leading treks across the Annapurna and Manaslu regions. Safety-first, story-always.',
         '+977-9800000000', '+9779800000000', 'pemba@example.com', 45)`
    ).run(guideId);

    const localId = db
      .prepare("INSERT INTO users (name, email, password_hash, role, avatar) VALUES (?, ?, ?, 'local', ?)")
      .run("Sarita Gurung", "sarita@example.com", bcrypt.hashSync("local1234", 10),
        "https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=400&q=80").lastInsertRowid;
    db.prepare(
      `INSERT INTO local_profiles (user_id, location, bio, interests, phone, whatsapp, email_public)
       VALUES (?, 'Palpa District', 'Born and raised in Tansen. I love sharing the hidden corners of Palpa with travellers.',
         'Local food, festivals, viewpoints, homestays', '+977-9811111111', '+9779811111111', 'sarita@example.com')`
    ).run(localId);

    const insDiary = db.prepare(
      `INSERT INTO diaries (user_id, title, slug, excerpt, story, region, difficulty, duration_days,
         distance_km, elevation_max, elevation_gain, cover_image, youtube_url, best_season,
         price, max_group_size, availability_note, featured, published)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );

    const trek = insDiary.run(
      guideId, "Silence above the clouds — Manang trek", "silence-above-the-clouds-manang-trek",
      "A slow journey through stone villages, high trails and cold Himalayan mornings.",
      "The road to Manang climbs through gorges and pine forest until the valley suddenly opens and the peaks of Annapurna fill the sky.\n\nMornings here are cold and impossibly clear. Stone houses hold together against the wind, prayer flags snap over the rooftops, and yaks graze on slopes that seem to lean into the clouds.\n\nAcclimatise properly, walk slowly, and let the valley set the pace.",
      "Annapurna Region", "Hard", 7, 68.4, 3540, 2210,
      "https://images.unsplash.com/photo-1592545876359-05f6a6351328?auto=format&fit=crop&w=1200&q=85",
      "https://www.youtube.com/watch?v=Scxs7L0vhZ4", "March to May, October to November",
      45, 8, "Available most of trekking season — book 2 weeks ahead.", 1
    ).lastInsertRowid;

    // Demo route (simplified line through the Marsyangdi valley)
    const coords = [
      [84.365, 28.560, 1860], [84.388, 28.573, 1990], [84.410, 28.590, 2160],
      [84.432, 28.607, 2380], [84.455, 28.622, 2620], [84.478, 28.636, 2905],
      [84.500, 28.649, 3210], [84.520, 28.658, 3450], [84.538, 28.663, 3540]
    ];
    const geojson = {
      type: "Feature",
      properties: { name: "Manang trail (demo)", coordTimes: [] },
      geometry: { type: "LineString", coordinates: coords }
    };
    db.prepare(
      `INSERT INTO routes (diary_id, original_name, format, geojson, distance_km, elev_min, elev_max, elev_gain)
       VALUES (?, 'manang-demo.gpx', 'gpx', ?, 68.4, 1860, 3540, 2210)`
    ).run(trek, JSON.stringify(geojson));

    const insIt = db.prepare(
      "INSERT INTO itineraries (diary_id, day_number, title, description) VALUES (?, ?, ?, ?)"
    );
    [
      ["Drive to Besisahar, jeep to Chame", "Follow the Marsyangdi river into the mountains."],
      ["Chame to Upper Pisang", "Pine forest, apple orchards and the first big views of Annapurna II."],
      ["Upper Pisang to Ngawal", "High route with monastery visits and huge valley panoramas."],
      ["Ngawal to Manang", "Gentle day into the walled old village of Manang. Acclimatisation."],
      ["Acclimatisation day", "Side trip to Ice Lake or Gangapurna viewpoint."],
      ["Explore Manang valley", "Bhojo Gumba, Milarepa cave, and the glacier lake."],
      ["Return / onward", "Jeep back or continue toward Thorong La with proper preparation."]
    ].forEach((d, i) => insIt.run(trek, i + 1, `Day ${i + 1}: ${d[0]}`, d[1]));

    const insPhoto = db.prepare(
      "INSERT INTO photos (diary_id, url, caption, lat, lng, sort_order) VALUES (?, ?, ?, ?, ?, ?)"
    );
    insPhoto.run(trek, "https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?auto=format&fit=crop&w=800&q=85",
      "Late afternoon light on the mountain.", 28.607, 84.432, 1);
    insPhoto.run(trek, "https://images.unsplash.com/photo-1544735716-392fe2489ffa?auto=format&fit=crop&w=1200&q=85",
      "Peaks above the morning mist.", 28.649, 84.500, 2);

    const localDiary = insDiary.run(
      localId, "The palace beside the river — Rani Mahal", "the-palace-beside-the-river-rani-mahal",
      "Architecture, history and a peaceful road leading down to the Kali Gandaki.",
      "Hidden beside the Kali Gandaki, Rani Mahal is one of Nepal's most atmospheric historical places. The walk down from Tansen passes through forest and small settlements before the white facade appears above the river.\n\nGo early for the best light, carry water for the climb back, and try the local snacks in Tansen bazaar afterwards.",
      "Palpa District", "Easy", 1, 12.5, 1350, 420,
      "https://images.unsplash.com/photo-1518005020951-eccb494ad742?auto=format&fit=crop&w=1200&q=85",
      "", "October to April", 0, 0, "", 0
    ).lastInsertRowid;
    insPhoto.run(localDiary, "https://images.unsplash.com/photo-1499696010180-025ef6e1a8f9?auto=format&fit=crop&w=1200&q=85",
      "The first view after the trail opened into the valley.", null, null, 1);
    insPhoto.run(localDiary, "https://images.unsplash.com/photo-1548013146-72479768bada?auto=format&fit=crop&w=800&q=85",
      "Local architecture and everyday history.", null, null, 2);

    console.log("Seeded demo guide (pemba@example.com / guide1234) and local contributor (sarita@example.com / local1234).");
  }
}
seed();

module.exports = { db, slugify, uniqueSlug };
