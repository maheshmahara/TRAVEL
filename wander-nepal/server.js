"use strict";
require("dotenv").config();
const path = require("path");
const express = require("express");
const session = require("express-session");

const publicRoutes = require("./routes/public");
const adminRoutes = require("./routes/admin");

const app = express();
const PORT = process.env.PORT || 3000;

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.use(
  session({
    secret: process.env.SESSION_SECRET || "dev-secret-change-me",
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 8 } // 8 hours
  })
);

// Expose flash messages + auth state to all templates
app.use((req, res, next) => {
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.isAdmin = Boolean(req.session.adminId);
  next();
});

app.use("/", publicRoutes);
app.use("/admin", adminRoutes);

// 404
app.use((req, res) => res.status(404).render("404"));

// Error handler
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render("404", { message: "Something went wrong on our side." });
});

app.listen(PORT, () => {
  console.log(`Wander Nepal running at http://localhost:${PORT}`);
  console.log(`Admin dashboard:        http://localhost:${PORT}/admin`);
});
