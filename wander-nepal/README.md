# Wander Nepal — Travel Diary Website

A full travel diary website with a professional backend. Visitors browse travel stories, photo galleries, maps and YouTube videos. You manage everything from a private admin dashboard — no code editing needed.

## Features

**Public website**
- Homepage with hero, latest stories, featured place spotlight, photo gallery, travel film and newsletter form
- A dedicated page for every place (`/place/your-story-slug`) with story, photo gallery with captions, Google Maps link and embedded YouTube video
- Fully responsive (mobile / tablet / desktop), same design as the original prototype

**Admin dashboard** (`/admin`)
- Secure login (bcrypt-hashed passwords, sessions) + change password
- Add / edit / delete places: title, location, category, story, excerpt, best season, travel type, map link, YouTube link, published/draft, featured toggle
- Photo manager: upload multiple images (or add by URL), edit captions, delete photos
- Newsletter subscribers list with CSV export
- Paste any YouTube link (watch / youtu.be / shorts) — the site converts it to an embed automatically

**Tech stack:** Node.js, Express, EJS templates, SQLite (built-in `node:sqlite` — zero native dependencies), Multer uploads, express-session + bcryptjs.

## Requirements

- Node.js **22.5 or newer** (uses the built-in SQLite module)

## Quick start

```bash
cd wander-nepal
npm install
cp .env.example .env    # then edit .env
npm start
```

Open http://localhost:3000 — the site is seeded with 3 sample places.
Admin: http://localhost:3000/admin — default login `admin` / `admin123`.

**Change the admin password immediately** (dashboard → Change password), and set a strong `SESSION_SECRET` in `.env`.

## Configuration (.env)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | 3000 | Server port |
| `SESSION_SECRET` | dev value | Session signing key — set a long random string in production |
| `ADMIN_USERNAME` | admin | Initial admin username (used only on first run) |
| `ADMIN_PASSWORD` | admin123 | Initial admin password (used only on first run) |
| `DATA_DIR` | ./data | Where the SQLite database is stored |

## Project structure

```
wander-nepal/
├── server.js            # Express app entry point
├── db/database.js       # SQLite schema, helpers, seed data
├── middleware/auth.js   # Login guard for admin routes
├── routes/
│   ├── public.js        # Homepage, place pages, subscribe
│   └── admin.js         # Login, places CRUD, photos, subscribers
├── views/               # EJS templates (public + admin)
├── public/
│   ├── css/             # style.css (site) + admin.css (dashboard)
│   ├── js/main.js       # Menu, video modal, flash messages
│   └── uploads/         # Uploaded photos land here
└── data/                # SQLite database (created on first run)
```

## Publishing workflow

1. Log in at `/admin` → **Add place** — fill in details and the story
2. **Manage photos** — upload images and write captions
3. Paste a YouTube link — it appears as an embedded player on the place page
4. Tick **Featured** to put a place in the homepage spotlight
5. Untick **Published** to keep a story as a draft

## Run with Docker (recommended for servers)

Requires Docker with the Compose plugin. From the project folder:

```bash
docker compose up -d --build
```

Open http://your-server-ip:3000 — admin at `/admin` (default `admin` / `admin123`).

Set real secrets before going live — either edit `docker-compose.yml` or create a `.env` file next to it:

```
SESSION_SECRET=a-long-random-string
ADMIN_USERNAME=admin
ADMIN_PASSWORD=your-strong-password
```

Useful commands:

```bash
docker compose logs -f          # watch logs
docker compose restart          # restart
docker compose down             # stop (data is kept in volumes)
docker compose up -d --build    # rebuild after code changes
```

The database and uploaded photos are stored in named Docker volumes (`wander_data`, `wander_uploads`), so they survive rebuilds and updates. To back them up:

```bash
docker run --rm -v wander-nepal_wander_data:/d -v $(pwd):/backup alpine tar czf /backup/data-backup.tar.gz -C /d .
docker run --rm -v wander-nepal_wander_uploads:/u -v $(pwd):/backup alpine tar czf /backup/uploads-backup.tar.gz -C /u .
```

For a public domain, put nginx or Caddy in front of port 3000 with HTTPS.

## Deployment (without Docker)

Any host that runs Node 22+ works. General steps:

1. Upload the project (without `node_modules`) or push to Git
2. `npm install`, set environment variables, `npm start`
3. Put it behind a reverse proxy (nginx/Caddy) with HTTPS

Notes for specific hosts:
- **Render / Railway / Fly.io** — build command `npm install`, start command `npm start`. Attach a persistent disk and point `DATA_DIR` at it (and mount `public/uploads`) so the database and photos survive redeploys.
- **VPS** — run with a process manager: `pm2 start server.js --name wander-nepal`
- Behind a proxy with HTTPS, consider setting `cookie.secure` in `server.js` and `app.set('trust proxy', 1)`.

## Backup

Everything lives in two places: the `data/` folder (database) and `public/uploads/` (photos). Copy both to back up the whole site.
