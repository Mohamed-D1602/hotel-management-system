// Database layer: schema, seed data and shared helpers.
// Generic multi-brand, multi-property schema. Any hotel brand can be added;
// Kanon Hotels (Khartoum + Makkah) is seeded as the first brand.
// Runs on Supabase/PostgreSQL when DATABASE_URL is set, otherwise on a local SQLite file
// (see dbdriver.js). All database calls are async.
const crypto = require("crypto");
const { db } = require("./dbdriver");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS brands (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY,
  brand_id INTEGER NOT NULL REFERENCES brands(id),
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  address TEXT,
  phone TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  timezone TEXT NOT NULL DEFAULT 'UTC',
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS room_types (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  name TEXT NOT NULL,
  description TEXT,
  capacity INTEGER NOT NULL DEFAULT 2,
  base_rate REAL NOT NULL DEFAULT 0,
  UNIQUE(property_id, name)
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  number TEXT NOT NULL,
  floor INTEGER,
  status TEXT NOT NULL DEFAULT 'available'
    CHECK (status IN ('available','occupied','out_of_service')),
  housekeeping TEXT NOT NULL DEFAULT 'clean'
    CHECK (housekeeping IN ('clean','dirty','inspected')),
  UNIQUE(property_id, number)
);

CREATE TABLE IF NOT EXISTS guests (
  id INTEGER PRIMARY KEY,
  full_name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  nationality TEXT,
  id_document TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reservations (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  property_id INTEGER NOT NULL REFERENCES properties(id),
  room_id INTEGER REFERENCES rooms(id),
  room_type_id INTEGER NOT NULL REFERENCES room_types(id),
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  check_in TEXT NOT NULL,   -- YYYY-MM-DD
  check_out TEXT NOT NULL,  -- YYYY-MM-DD
  adults INTEGER NOT NULL DEFAULT 1,
  children INTEGER NOT NULL DEFAULT 0,
  nightly_rate REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'booked'
    CHECK (status IN ('booked','checked_in','checked_out','cancelled','no_show')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  reservation_id INTEGER NOT NULL REFERENCES reservations(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL DEFAULT 'cash'
    CHECK (method IN ('cash','card','bank_transfer','mobile_money','other')),
  reference TEXT,
  paid_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','manager','staff')),
  property_id INTEGER REFERENCES properties(id)  -- NULL = all properties
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY,
  property_id INTEGER REFERENCES properties(id),
  actor TEXT NOT NULL,           -- user name or 'Online guest'
  action TEXT NOT NULL,          -- e.g. booking_created, check_in, payment
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_res_property_dates
  ON reservations(property_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_rooms_property ON rooms(property_id);
`;

// ---------------------------------------------------------------- helpers
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(":");
  const candidate = crypto.scryptSync(password, salt, 64).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(hash, "hex"), Buffer.from(candidate, "hex"));
}

function reservationCode() {
  return "R" + Date.now().toString(36).toUpperCase() +
    crypto.randomBytes(2).toString("hex").toUpperCase();
}

// ---------------------------------------------------------------- seed
async function seed() {
  const hasBrand = (await db.prepare("SELECT COUNT(*) AS n FROM brands").get()).n;
  if (hasBrand > 0) return;

  const seedTx = db.transaction(async () => {
    const brandId = (await db
      .prepare("INSERT INTO brands (name, slug) VALUES (?, ?)")
      .run("Kanon Hotels", "kanon-hotels")).lastInsertRowid;

    const insertProperty = db.prepare(`
      INSERT INTO properties (brand_id, name, city, country, address, phone, currency, timezone)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);

    const khartoumId = (await insertProperty.run(
      brandId, "Kanon Hotel Khartoum", "Khartoum", "Sudan",
      "15th Street, Al-Amarat, P.O. Box 2425",
      "+249 183 59 59 59 / +249 183 59 55 55", "USD", "Africa/Khartoum"
    )).lastInsertRowid;

    const makkahId = (await insertProperty.run(
      brandId, "Kanon Hotel Makkah", "Makkah", "Saudi Arabia",
      "", "", "SAR", "Asia/Riyadh"
    )).lastInsertRowid;

    // Real Kanon Hotel Khartoum rate card (rates in USD, inclusive of service & taxes)
    const insertType = db.prepare(`
      INSERT INTO room_types (property_id, name, description, capacity, base_rate)
      VALUES (?, ?, ?, ?, ?)`);

    const khartoumTypes = [
      ["Single Room", "En-suite single room (rooms x02, x04, x05)", 1, 200],
      ["Deluxe Room", "En-suite deluxe room (rooms x03, x06, x07)", 2, 220],
      ["Superior Single", "Corner single, floors 5-10 (rooms x01)", 1, 250],
      ["Superior Double", "Spacious double (rooms 301, 401)", 2, 270],
      ["Executive Twin", "Twin double for two guests (rooms x08)", 2, 250],
      ["11th Floor Deluxe", "Top-floor rooms 1101-1103 with city views", 2, 300],
    ];
    const typeByName = {};
    for (const t of khartoumTypes) {
      typeByName[t[0]] = (await insertType.run(khartoumId, ...t)).lastInsertRowid;
    }

    await insertType.run(khartoumId, "Kanon Suites (37th Street wing)",
      "Spacious suites at our 37th Street, Khartoum 2 address · +249 183 58 88 88", 3, 0);
    await insertType.run(makkahId, "Standard Room", "En-suite room", 2, 0);
    await insertType.run(makkahId, "Suite", "Suite with lounge", 3, 0);

    // Starter room inventory following the real numbering pattern.
    // The hotel has 124 en-suite rooms — extend from the Rooms screen as needed.
    const insertRoom = db.prepare(`
      INSERT INTO rooms (property_id, room_type_id, number, floor)
      VALUES (?, ?, ?, ?)`);
    const typeForRoom = (floor, suffix) => {
      if (["02", "04", "05"].includes(suffix)) return typeByName["Single Room"];
      if (["03", "06", "07"].includes(suffix)) return typeByName["Deluxe Room"];
      if (suffix === "08") return typeByName["Executive Twin"];
      if (suffix === "01") {
        return floor >= 5 ? typeByName["Superior Single"] : typeByName["Superior Double"];
      }
      return typeByName["Deluxe Room"];
    };
    for (let floor = 2; floor <= 10; floor++) {
      for (const suffix of ["01", "02", "03", "04", "05", "06", "07", "08"]) {
        await insertRoom.run(khartoumId, typeForRoom(floor, suffix), `${floor}${suffix}`, floor);
      }
    }
    for (const n of ["1101", "1102", "1103"]) {
      await insertRoom.run(khartoumId, typeByName["11th Floor Deluxe"], n, 11);
    }

    // Default admin — change this password immediately after first login.
    await db.prepare(`
      INSERT INTO users (name, email, password_hash, role)
      VALUES (?, ?, ?, 'admin')`)
      .run("Administrator", "admin@kanon.example", hashPassword("admin123"));
  });

  await seedTx();
  console.log("Seeded: Kanon Hotels brand, Khartoum + Makkah properties, default admin.");
}

// Adds a column if it is missing (works on SQLite and PostgreSQL).
async function addColumn(table, column, type) {
  try { await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`); }
  catch (e) { if (!/duplicate column|already exists/i.test(e.message)) throw e; }
}

async function migrate() {
  // Payments in more than one currency: amount stays in the property's currency
  // (so balances and reports keep working); what the guest actually handed over is kept too.
  await addColumn("payments", "currency", "TEXT");
  await addColumn("payments", "amount_original", "REAL");
  await addColumn("payments", "fx_rate", "REAL");
  // Hotel bank account for transfers, and the last exchange rate used (SDG per 1 USD).
  await addColumn("properties", "bank_account_name", "TEXT");
  await addColumn("properties", "bank_account_number", "TEXT");
  await addColumn("properties", "fx_rate_sdg", "REAL");
  // Placeholder account until the hotel's real details are entered under Properties.
  await db.prepare(`
    UPDATE properties SET bank_account_name = 'Kanon Hotel', bank_account_number = '0012 3456 7890'
    WHERE bank_account_number IS NULL`).run();

  // One-time migration: earlier versions seeded the Saudi property as Jeddah.
  await db.prepare(`
    UPDATE properties SET name = 'Kanon Hotel Makkah', city = 'Makkah'
    WHERE name = 'Kanon Hotel Jeddah'`).run();

  // One-time migration: Kanon Hotel Suites is a wing of Khartoum, not a separate branch.
  const suitesRow = await db.prepare(
    "SELECT id FROM properties WHERE name = 'Kanon Hotel Suites' AND active = 1").get();
  if (suitesRow) {
    const kh = await db.prepare(
      "SELECT id FROM properties WHERE name = 'Kanon Hotel Khartoum'").get();
    if (kh) {
      await db.prepare(`
        INSERT OR IGNORE INTO room_types (property_id, name, description, capacity, base_rate)
        VALUES (?, 'Kanon Suites (37th Street wing)',
                'Spacious suites at our 37th Street, Khartoum 2 address · +249 183 58 88 88', 3, 0)`)
        .run(kh.id);
    }
    await db.prepare("UPDATE properties SET active = 0 WHERE id = ?").run(suitesRow.id);
  }

  // Admin password from the environment (set ADMIN_PASSWORD on the host, e.g. Render).
  // Keeps the real password out of the public repository. Applied on every start,
  // so changing the variable and restarting resets the admin password.
  if (process.env.ADMIN_PASSWORD) {
    if (process.env.ADMIN_PASSWORD.length < 10) {
      console.warn("ADMIN_PASSWORD ignored: use at least 10 characters.");
    } else {
      const adminEmail = (process.env.ADMIN_EMAIL || "admin@kanon.example").toLowerCase();
      const changed = (await db.prepare("UPDATE users SET password_hash = ? WHERE email = ? AND role = 'admin'")
        .run(hashPassword(process.env.ADMIN_PASSWORD), adminEmail)).changes;
      if (changed) console.log(`Admin password for ${adminEmail} set from ADMIN_PASSWORD.`);
    }
  }
}

// Creates tables (core + any extra schemas from other modules), seeds and migrates.
async function initDatabase(extraSchemas = []) {
  await db.exec(SCHEMA);
  for (const s of extraSchemas) await db.exec(s);
  await seed();
  await migrate();
  console.log(`Database: ${db.engine === "postgres" ? "PostgreSQL (DATABASE_URL)" : "local SQLite file"}`);
}

async function logActivity(propertyId, actor, action, details = "") {
  await db.prepare(`
    INSERT INTO activity_log (property_id, actor, action, details)
    VALUES (?, ?, ?, ?)`).run(propertyId, actor, action, details);
}

module.exports = { db, hashPassword, verifyPassword, reservationCode, logActivity, initDatabase };
