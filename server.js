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
const { initDatabase } = require("./src/db");
const { REGISTRATION_SCHEMA, registerRegistrationRoutes, protectDocuments } = require("./src/registration-routes");
const { seedDemo, registerDemoRoutes } = require("./src/demo");
const { REQUESTS_SCHEMA, registerRequestRoutes } = require("./src/request-routes");

const app = express();
// JSON bodies up to 100 KB, except ID-copy uploads which parse their own (larger) body.
const smallJson = express.json();
app.use((req, res, next) => (/^\/api\/reservations\/\d+\/documents$/.test(req.path) && req.method === "POST")
  ? next() : smallJson(req, res, next));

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

// Errors (for example a database problem) come back as JSON the screens can show.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === "entity.too.large") return res.status(413).json({ error: "That is too much data to send at once." });
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "The request could not be read." });
  console.error(err);
  res.status(500).json({ error: "Something went wrong on the server. Please try again." });
});

const PORT = process.env.PORT || 3000;

// Set up the database (tables, seed data, demo data), then start listening.
(async () => {
  try {
    await initDatabase([REGISTRATION_SCHEMA, REQUESTS_SCHEMA]);
    await protectDocuments(); // ID copies: closed to Supabase's public API keys
    await seedDemo(); // only when DEMO_MODE=1
  } catch (err) {
    console.error("Could not set up the database:", err.message);
    if (process.env.DATABASE_URL) {
      console.error(require("./src/dbdriver").describeDatabaseUrl(process.env.DATABASE_URL));
      console.error("Check DATABASE_URL (Supabase → Connect → Session pooler) and that the project is not paused.");
    } else {
      console.error("Check that the data folder is writable.");
    }
    process.exit(1);
  }
app.listen(PORT, () => {
  console.log(`Hotel Management System running on http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD && !["1", "true"].includes(process.env.DEMO_MODE)) {
    console.log("WARNING: admin is using the default password from the README. Set ADMIN_PASSWORD on the host.");
  }
});
})();
