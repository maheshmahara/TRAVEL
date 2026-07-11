"use strict";
function requireAuth(req, res, next) {
  if (req.session && req.session.adminId) return next();
  req.session.flash = { type: "error", text: "Please log in first." };
  res.redirect("/admin/login");
}
module.exports = { requireAuth };
