"use strict";
const express = require("express");
const bcrypt = require("bcryptjs");
const { db } = require("../db/database");
const { requireAdmin } = require("../middleware/auth");

const router = express.Router();

function flash(req, type, text) {
  req.session.flash = { type, text };
}

// Old /admin/login links -> unified login
router.get("/login", (req, res) => res.redirect("/login"));

router.get("/", requireAdmin, (req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.created_at,
         COALESCE(gp.verified, 0) AS verified, gp.license_number,
         (SELECT COUNT(*) FROM diaries d WHERE d.user_id = u.id) AS diary_count
       FROM users u LEFT JOIN guide_profiles gp ON gp.user_id = u.id
       ORDER BY u.created_at DESC`
    )
    .all();
  const diaries = db
    .prepare(
      `SELECT d.id, d.title, d.slug, d.published, d.created_at, u.name AS author_name, u.role AS author_role
       FROM diaries d JOIN users u ON u.id = d.user_id ORDER BY d.created_at DESC LIMIT 50`
    )
    .all();
  const stats = {
    users: users.length,
    guides: users.filter((u) => u.role === "guide").length,
    locals: users.filter((u) => u.role === "local").length,
    diaries: db.prepare("SELECT COUNT(*) AS c FROM diaries").get().c,
    bookings: db.prepare("SELECT COUNT(*) AS c FROM booking_requests").get().c,
    subscribers: db.prepare("SELECT COUNT(*) AS c FROM subscribers").get().c
  };
  res.render("admin/dashboard", { users, diaries, stats });
});

// Verify / unverify a guide
router.post("/guides/:id/verify", requireAdmin, (req, res) => {
  const row = db.prepare("SELECT verified FROM guide_profiles WHERE user_id = ?").get(req.params.id);
  if (row) {
    db.prepare("UPDATE guide_profiles SET verified = ? WHERE user_id = ?")
      .run(row.verified ? 0 : 1, req.params.id);
    flash(req, "success", row.verified ? "Verification removed." : "Guide verified ✔");
  }
  res.redirect("/admin");
});

// Delete a user (and their content, via FK cascade)
router.post("/users/:id/delete", requireAdmin, (req, res) => {
  const target = db.prepare("SELECT * FROM users WHERE id = ?").get(req.params.id);
  if (!target || target.role === "admin") {
    flash(req, "error", "Cannot delete that account.");
    return res.redirect("/admin");
  }
  db.prepare("DELETE FROM users WHERE id = ?").run(target.id);
  flash(req, "success", `Deleted account "${target.name}".`);
  res.redirect("/admin");
});

// Unpublish / publish any diary
router.post("/diaries/:id/toggle", requireAdmin, (req, res) => {
  const d = db.prepare("SELECT published FROM diaries WHERE id = ?").get(req.params.id);
  if (d) db.prepare("UPDATE diaries SET published = ? WHERE id = ?").run(d.published ? 0 : 1, req.params.id);
  res.redirect("/admin");
});

/* ---------- subscribers ---------- */
router.get("/subscribers", requireAdmin, (req, res) => {
  const subscribers = db.prepare("SELECT * FROM subscribers ORDER BY created_at DESC").all();
  res.render("admin/subscribers", { subscribers });
});

router.get("/subscribers.csv", requireAdmin, (req, res) => {
  const rows = db.prepare("SELECT email, created_at FROM subscribers ORDER BY created_at").all();
  const csv = "email,subscribed_at\n" + rows.map((r) => `${r.email},${r.created_at}`).join("\n");
  res.setHeader("Content-Type", "text/csv");
  res.setHeader("Content-Disposition", "attachment; filename=subscribers.csv");
  res.send(csv);
});

router.post("/subscribers/:id/delete", requireAdmin, (req, res) => {
  db.prepare("DELETE FROM subscribers WHERE id = ?").run(req.params.id);
  flash(req, "success", "Subscriber removed.");
  res.redirect("/admin/subscribers");
});

/* ---------- change password ---------- */
router.post("/password", requireAdmin, (req, res) => {
  const { current_password, new_password } = req.body;
  const admin = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.id);
  if (!admin || !bcrypt.compareSync(String(current_password || ""), admin.password_hash)) {
    flash(req, "error", "Current password is incorrect.");
    return res.redirect("/admin");
  }
  if (String(new_password || "").length < 8) {
    flash(req, "error", "New password must be at least 8 characters.");
    return res.redirect("/admin");
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(bcrypt.hashSync(new_password, 10), admin.id);
  flash(req, "success", "Password updated.");
  res.redirect("/admin");
});

module.exports = router;
