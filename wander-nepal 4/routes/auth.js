"use strict";
const express = require("express");
const bcrypt = require("bcryptjs");
const { db } = require("../db/database");

const router = express.Router();

function flash(req, type, text) {
  req.session.flash = { type, text };
}

router.get("/register", (req, res) => {
  if (req.session.userId) return res.redirect("/dashboard");
  res.render("auth/register");
});

router.post("/register", (req, res) => {
  const name = String(req.body.name || "").trim();
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const role = ["visitor", "guide", "local"].includes(req.body.role) ? req.body.role : "visitor";

  if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    flash(req, "error", "Please provide your name and a valid email.");
    return res.redirect("/register");
  }
  if (password.length < 8) {
    flash(req, "error", "Password must be at least 8 characters.");
    return res.redirect("/register");
  }
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
    flash(req, "error", "An account with that email already exists.");
    return res.redirect("/register");
  }

  const userId = db
    .prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)")
    .run(name, email, bcrypt.hashSync(password, 10), role).lastInsertRowid;

  if (role === "guide") {
    db.prepare(
      "INSERT INTO guide_profiles (user_id, license_number, email_public) VALUES (?, ?, ?)"
    ).run(userId, String(req.body.license_number || "").trim(), email);
  } else if (role === "local") {
    db.prepare(
      "INSERT INTO local_profiles (user_id, location, email_public) VALUES (?, ?, ?)"
    ).run(userId, String(req.body.location || "").trim(), email);
  }

  req.session.userId = userId;
  flash(req, "success",
    role === "visitor"
      ? "Welcome to Wander Nepal!"
      : "Welcome! Complete your profile so travellers can find you.");
  res.redirect(role === "visitor" ? "/" : "/dashboard/profile");
});

router.get("/login", (req, res) => {
  if (req.session.userId) return res.redirect("/dashboard");
  res.render("auth/login");
});

router.post("/login", (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    flash(req, "error", "Invalid email or password.");
    return res.redirect("/login");
  }
  req.session.userId = user.id;
  const dest = req.session.returnTo || (user.role === "visitor" ? "/" : "/dashboard");
  delete req.session.returnTo;
  res.redirect(dest);
});

router.get("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});

module.exports = router;
