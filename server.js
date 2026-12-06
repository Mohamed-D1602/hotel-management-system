// Hotel Management System — server entry point.
// Generic multi-brand HMS. First brand: Kanon Hotels (Khartoum + Jeddah).

const path = require("path");
const express = require("express");

const { registerAuthRoutes } = require("./src/auth");
const { registerCoreRoutes } = require("./src/core-routes");
const { registerReservationRoutes } = require("./src/reservation-routes");
const { registerPublicRoutes } = require("./src/public-routes");
const { registerRegistrationRoutes } = require("./src/registration-routes");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

registerAuthRoutes(app);
registerCoreRoutes(app);
registerReservationRoutes(app);
registerPublicRoutes(app);
registerRegistrationRoutes(app);

// Health check
app.get("/api/health", (req, res) => res.json({ ok: true, service: "hms" }));

// Fallbacks:
//   /admin  → staff front-desk app
//   /book   → guest booking site (live availability + online booking)
//   /staff  → staff login page (served by express.static from public/staff/)
//   anything else → redirect to the marketing home page
app.use((req, res, next) => {
  if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
  if (req.path === "/admin" || req.path.startsWith("/admin/")) {
    return res.sendFile(path.join(__dirname, "public", "admin", "index.html"));
  }
  if (req.path === "/book" || req.path.startsWith("/book/")) {
    return res.sendFile(path.join(__dirname, "public", "book.html"));
  }
  if (req.path !== "/") return res.redirect("/"); // home page uses relative links
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Hotel Management System running on http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log("WARNING: admin is using the default password from the README. Set ADMIN_PASSWORD on the host.");
  }
});
