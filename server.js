// Hotel Management System — server entry point.
// Generic multi-brand HMS. First brand: Kanon Hotels (Khartoum + Jeddah).

const path = require("path");
const express = require("express");

// Private settings (admin password etc.) from a .env file next to this one.
// .env is never uploaded to GitHub (see .gitignore). Copy .env.example to .env to start.
const envFile = path.join(__dirname, ".env");
if (require("fs").existsSync(envFile) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envFile);
}

const { registerAuthRoutes } = require("./src/auth");
const { registerCoreRoutes } = require("./src/core-routes");
const { registerReservationRoutes } = require("./src/reservation-routes");
const { registerPublicRoutes } = require("./src/public-routes");
const { registerRegistrationRoutes } = require("./src/registration-routes");
const { seedDemo, registerDemoRoutes } = require("./src/demo");
const { registerRequestRoutes } = require("./src/request-routes");

const app = express();
app.use(express.json());

// The public website on GitHub Pages calls the booking API from another address.
// Allow that (and only the public, no-login endpoints) from the listed origins.
const PUBLIC_ORIGINS = (process.env.PUBLIC_ORIGINS || "https://mohamed-d1602.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);
app.use("/api/public", (req, res, next) => {
  const origin = req.headers.origin;
  if (origin && PUBLIC_ORIGINS.includes(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Vary", "Origin");
    res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.static(path.join(__dirname, "public")));

registerAuthRoutes(app);
registerCoreRoutes(app);
registerReservationRoutes(app);
registerPublicRoutes(app);
registerRegistrationRoutes(app);
registerDemoRoutes(app);
registerRequestRoutes(app);
seedDemo(); // only when DEMO_MODE=1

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
  if (!process.env.ADMIN_PASSWORD && !["1", "true"].includes(process.env.DEMO_MODE)) {
    console.log("WARNING: admin is using the default password from the README. Set ADMIN_PASSWORD on the host.");
  }
});
