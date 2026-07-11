# Wander Nepal v2 — Community Travel Platform

A multi-role travel diary platform where **licensed trekking guides** and **local people** share travel stories, GPS routes and photos — and travellers can find and book them. Same design as v1, now a full community portal.

## User roles

| Role | Can do |
|---|---|
| **Visitor** | Browse diaries, search & filter, view routes/photos, contact guides & locals, register |
| **Guide** | Everything visitors can + profile with license/verification badge, upload diaries, GPX/KML/KMZ routes, photos & videos, itineraries, pricing, availability calendar, receive & manage booking requests |
| **Local Contributor** | Profile with location/interests, upload diaries, routes, photos, share local recommendations — no booking functionality |
| **Admin** | Verify guides (✔ badge), moderate content, delete users, manage subscribers |

## Features

- **Homepage** — latest uploads from all users; each card shows cover, title, author with profile picture and role badge (✔ Licensed Guide / 📍 Local Contributor), difficulty, duration, distance, region, photo count, date
- **Diary pages** — hero image, story, **interactive Leaflet map** with the uploaded route and **photo markers**, **elevation profile**, trek itinerary timeline, YouTube embed, comments (future ready)
- **Conditional contact section** — guide diaries show "Need a Guide?" Yes/No with profile, itinerary, price, availability and a **Book Guide** form; local contributor diaries show a contact card only (no pricing/booking)
- **Guide directory** (`/guides`) and **profile pages** with stats (diaries, routes, photos, experience) and all their treks
- **Local Contributors directory** (`/locals`) and profile pages
- **Dashboards** — role-aware: profile, diaries, routes, photos, availability, pricing, booking requests
- **4-step upload wizard** — 1) basic info → 2) GPX/KML/KMZ route (distance & elevation calculated automatically) → 3) photos with **automatic placement via EXIF GPS or timestamp matching** plus manual coordinates → 4) guide-only fields (price, itinerary, duration, group size, availability) and publish
- **Search & filters** — region, difficulty, guide/local author, duration, distance, elevation, keyword
- **Newsletter** with subscriber management and CSV export
- v1 data (places/photos) is **migrated automatically** on first start

**Tech stack:** Node.js 22+, Express, EJS, SQLite (built-in `node:sqlite`, zero native deps), Leaflet + OpenStreetMap, Multer, exifr (EXIF GPS), fast-xml-parser + adm-zip (GPX/KML/KMZ).

## Run with Docker (recommended)

```bash
docker compose up -d --build
```

Open http://your-server-ip:3000

**Default accounts (fresh install, change immediately):**

| Account | Email | Password |
|---|---|---|
| Site admin | `admin@wander.local` | `admin123` |
| Demo guide | `pemba@example.com` | `guide1234` |
| Demo local | `sarita@example.com` | `local1234` |

Set secrets in a `.env` file next to `docker-compose.yml`:

```
SESSION_SECRET=a-long-random-string
ADMIN_EMAIL=you@yourdomain.com
ADMIN_PASSWORD=your-strong-password
```

Database and uploads persist in Docker volumes (`wander_data`, `wander_uploads`).

```bash
docker compose logs -f          # watch logs
docker compose up -d --build    # rebuild after code changes
docker compose down             # stop (data kept)
```

## Run without Docker

Requires Node.js **22.5+**.

```bash
npm install
cp .env.example .env   # edit values
npm start              # http://localhost:3000
```

## Project structure

```
wander-nepal/
├── server.js               # Express entry point
├── db/database.js          # Schema, relationships, seed, v1 migration
├── lib/geo.js              # GPX/KML/KMZ → GeoJSON + stats; photo time matching
├── middleware/auth.js      # Session auth + role guards
├── routes/
│   ├── public.js           # Home, diaries, search, guides, locals, booking, geojson API
│   ├── auth.js             # Register / login / logout
│   ├── dashboard.js        # Role dashboards, 4-step wizard, photos, availability, bookings
│   └── admin.js            # Guide verification, moderation, subscribers
├── views/                  # EJS templates (public, auth, dashboard, admin)
├── public/
│   ├── css/                # style.css (site) + admin.css (dashboards)
│   ├── js/                 # main.js, trek-map.js (Leaflet + elevation canvas)
│   └── uploads/            # photos + routes/ (original GPX/KML/KMZ files)
└── data/                   # SQLite database
```

## Database relationships

`users` (role: guide/local/visitor/admin) ← `guide_profiles` / `local_profiles` (1:1) •
`diaries` belongs to user • `routes` belongs to diary • `photos` belongs to diary (+ optional route) •
`itineraries` belongs to diary • `booking_requests` belongs to guide + diary •
`availability_ranges` belongs to guide • `comments` / `reviews` tables ready for future features.

## Future ready

The schema and routes are structured for: ratings & reviews, online payments, tour packages,
chat, saved trips, notifications, multi-language, AI trek summaries, weather, offline GPX
downloads (original route files are already stored under `public/uploads/routes/`).

## Backup

Copy `data/` (database) and `public/uploads/` (photos + route files) — that's the whole site.
With Docker, back up the two named volumes.
