"use strict";
const { db } = require("../db/database");

// Attach the logged-in user (if any) to req.user and res.locals.user
function attachUser(req, res, next) {
  res.locals.user = null;
  if (req.session && req.session.userId) {
    const user = db
      .prepare("SELECT id, name, email, role, avatar FROM users WHERE id = ?")
      .get(req.session.userId);
    if (user) {
      req.user = user;
      res.locals.user = user;
    } else {
      delete req.session.userId;
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (req.user) return next();
  req.session.flash = { type: "error", text: "Please log in first." };
  req.session.returnTo = req.originalUrl;
  res.redirect("/login");
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) {
      req.session.flash = { type: "error", text: "Please log in first." };
      req.session.returnTo = req.originalUrl;
      return res.redirect("/login");
    }
    if (!roles.includes(req.user.role)) {
      req.session.flash = { type: "error", text: "You do not have access to that page." };
      return res.redirect("/dashboard");
    }
    next();
  };
}

// Creators are guides, local contributors and admins
const requireCreator = requireRole("guide", "local", "admin");
const requireAdmin = requireRole("admin");

module.exports = { attachUser, requireLogin, requireRole, requireCreator, requireAdmin };
