// Website requests inbox: room, delegation, conference hall and table requests.
// They arrive two ways:
//   1. Automatically, when the website runs from this server (POST /api/public/requests).
//   2. Pasted by staff from WhatsApp (POST /api/requests/import), for requests sent from
//      the static website on GitHub Pages.
// A room request can be turned into a reservation in one click.
const { db, reservationCode, logActivity } = require("./db");
const { requireAuth } = require("./auth");

const REQUESTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS website_requests (
  id INTEGER PRIMARY KEY,
  property_id INTEGER REFERENCES properties(id),
  type TEXT NOT NULL CHECK (type IN ('room','delegation','conference','dining','other')),
  ref TEXT,
  name TEXT,
  whatsapp TEXT,
  email TEXT,
  summary TEXT,
  data TEXT NOT NULL DEFAULT '{}',
  message TEXT,
  source TEXT NOT NULL DEFAULT 'website',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','handled','dismissed')),
  reservation_id INTEGER REFERENCES reservations(id),
  handled_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_requests_status ON website_requests(property_id, status);
`;

const TYPES = ["room", "delegation", "conference", "dining", "other"];
const clip = (v, n = 500) => (v == null ? "" : String(v).slice(0, n));

async function khartoumId() {
  return (await db.prepare("SELECT id FROM properties WHERE name = 'Kanon Hotel Khartoum'").get())?.id
    || (await db.prepare("SELECT id FROM properties ORDER BY id LIMIT 1").get())?.id || null;
}

function typeFromTitle(title) {
  const t = (title || "").toLowerCase();
  if (t.includes("delegation") || t.includes("corporate")) return "delegation";
  if (t.includes("conference") || t.includes("hall")) return "conference";
  if (t.includes("table")) return "dining";
  if (t.includes("booking request")) return "room";
  return "other";
}

// "10 Jan 2027" / "Mon, 10 Jan 2027" / "2027-01-10" → "2027-01-10"
function toIso(s) {
  if (!s) return null;
  const m = String(s).match(/\d{4}-\d{2}-\d{2}/);
  if (m) return m[0];
  const cleaned = String(s).replace(/\(.*?\)/g, "").replace(/^[A-Za-z]{3},\s*/, "").trim();
  const d = new Date(cleaned + " UTC");
  return isNaN(d) ? null : d.toISOString().slice(0, 10);
}

function summarise(type, d) {
  const parts = [];
  if (type === "room") parts.push(d.room, d.check_in && d.check_out ? `${d.check_in} → ${d.check_out}` : "", d.guests);
  if (type === "delegation") parts.push(d.organisation, d.check_in && d.check_out ? `${d.check_in} → ${d.check_out}` : "",
    d.rooms ? `${d.rooms} rooms` : "", d.guests ? `${d.guests} guests` : "");
  if (type === "conference") parts.push(d.hall, d.event_date, d.attendees ? `${d.attendees} attendees` : "", d.organisation);
  if (type === "dining") parts.push(d.restaurant, d.date, d.time, d.guests ? `${d.guests} guests` : "");
  return parts.filter(Boolean).join(" · ").slice(0, 300);
}

// Turns "Label: value" lines into normalised fields.
function fieldsFromLines(lines) {
  const raw = {};
  lines.forEach((line) => {
    const m = line.match(/^\s*\*?([^:*]{2,40}):\s*(.+?)\s*\*?$/);
    if (m) raw[m[1].trim().toLowerCase()] = m[2].trim();
  });
  const get = (...keys) => keys.map((k) => raw[k]).find(Boolean) || "";
  const guestsLine = get("guests", "number of guests");
  const adults = (guestsLine.match(/(\d+)\s*adult/) || [])[1];
  const children = (guestsLine.match(/(\d+)\s*child/) || [])[1];
  const roomLine = get("room");
  const roomsCount = (roomLine.match(/^(\d+)\s*×/) || [])[1];
  return {
    ref: get("reference"),
    name: get("name", "contact name"),
    whatsapp: get("whatsapp"),
    email: get("email"),
    nationality: get("nationality"),
    organisation: get("organisation"),
    check_in: toIso(get("check-in")),
    check_out: toIso(get("check-out")),
    room: roomLine.replace(/^\d+\s*×\s*/, ""),
    rooms: roomsCount || get("number of rooms", "rooms"),
    guests: guestsLine,
    adults: adults || get("adults"),
    children: children || get("children"),
    hall: get("hall"),
    event_date: get("event date"),
    attendees: get("attendees"),
    restaurant: get("restaurant"),
    date: get("date"),
    time: get("time"),
    extras: get("other arrangements", "services", "catering"),
    notes: get("notes"),
    raw,
  };
}

async function insertRequest({ type, ref, data, message, source, propertyId }) {
  const id = (await db.prepare(`
    INSERT INTO website_requests (property_id, type, ref, name, whatsapp, email, summary, data, message, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(propertyId || (await khartoumId()), type, clip(ref, 40), clip(data.name, 120), clip(data.whatsapp, 40),
         clip(data.email, 120), summarise(type, data), JSON.stringify(data).slice(0, 8000),
         clip(message, 4000), source)).lastInsertRowid;
  (await logActivity(propertyId || (await khartoumId()), source === "whatsapp" ? "Staff (pasted from WhatsApp)" : "Website",
    "website_request", `${type} request ${ref || ""} · ${data.name || ""}`));
  return id;
}

// Very small rate limit for the public endpoint: 20 requests per address per 10 minutes.
const hits = new Map();
function tooMany(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < win);
  list.push(now); hits.set(ip, list);
  return list.length > 20;
}

function registerRequestRoutes(app) {
  // Public: the website sends a copy of each request here (in addition to WhatsApp).
  app.post("/api/public/requests", async (req, res) => {
    if (tooMany(req.ip)) return res.status(429).json({ error: "Too many requests, please try later" });
    const b = req.body || {};
    const type = TYPES.includes(b.type) ? b.type : "other";
    const message = clip(b.message, 4000);
    if (!message) return res.status(400).json({ error: "Empty request" });
    const parsed = fieldsFromLines(message.split("\n"));
    const data = { ...parsed, ...(b.data && typeof b.data === "object" ? b.data : {}) };
    delete data.raw;
    if (!data.name || !data.whatsapp) return res.status(400).json({ error: "Name and WhatsApp number are required" });
    const id = (await insertRequest({ type, ref: b.ref || parsed.ref, data, message, source: "website" }));
    res.status(201).json({ ok: true, id });
  });

  // Staff: paste a request message received on WhatsApp.
  app.post("/api/requests/import", requireAuth, async (req, res) => {
    const text = clip(req.body?.text, 4000).trim();
    if (!text) return res.status(400).json({ error: "Paste the WhatsApp message first" });
    const lines = text.split(/\r?\n/);
    const titleLine = lines.find((l) => l.trim()) || "";
    const data = fieldsFromLines(lines);
    delete data.raw;
    const type = typeFromTitle(titleLine);
    if (!data.name && !data.whatsapp) {
      return res.status(400).json({ error: "This doesn't look like a Kanon website request (no name or WhatsApp number found)" });
    }
    if (data.ref) {
      const dup = (await db.prepare("SELECT id FROM website_requests WHERE ref = ?").get(data.ref));
      if (dup) return res.status(409).json({ error: `Request ${data.ref} is already in the inbox` });
    }
    const id = (await insertRequest({ type, ref: data.ref, data, message: text, source: "whatsapp",
                               propertyId: Number(req.body?.property_id) || null }));
    res.status(201).json({ ok: true, id, type });
  });

  app.get("/api/properties/:id/requests", requireAuth, async (req, res) => {
    const status = ["new", "handled", "dismissed"].includes(req.query.status) ? req.query.status : null;
    const rows = (await db.prepare(`
      SELECT * FROM website_requests WHERE property_id = ? ${status ? "AND status = ?" : ""}
      ORDER BY CASE status WHEN 'new' THEN 0 ELSE 1 END, created_at DESC LIMIT 300`)
      .all(...[Number(req.params.id), status].filter((x) => x !== null)));
    res.json(rows.map((r) => ({ ...r, data: JSON.parse(r.data || "{}") })));
  });

  app.get("/api/properties/:id/requests/count", requireAuth, async (req, res) => {
    res.json((await db.prepare("SELECT COUNT(*) AS n FROM website_requests WHERE property_id = ? AND status = 'new'")
      .get(Number(req.params.id))));
  });

  app.post("/api/requests/:id/status", requireAuth, async (req, res) => {
    const status = req.body?.status;
    if (!["new", "handled", "dismissed"].includes(status)) return res.status(400).json({ error: "Unknown status" });
    const r = (await db.prepare("SELECT * FROM website_requests WHERE id = ?").get(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Request not found" });
    (await db.prepare("UPDATE website_requests SET status = ?, handled_by = ? WHERE id = ?").run(status, req.user.name, r.id));
    (await logActivity(r.property_id, req.user.name, "website_request", `${r.ref || "Request"} marked ${status}`));
    res.json({ ok: true });
  });

  // Room request → guest + reservation (status booked), then the request is marked handled.
  app.post("/api/requests/:id/convert", requireAuth, async (req, res) => {
    const r = (await db.prepare("SELECT * FROM website_requests WHERE id = ?").get(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Request not found" });
    if (r.reservation_id) return res.status(400).json({ error: "A reservation was already created for this request" });
    const d = JSON.parse(r.data || "{}");
    const b = req.body || {};
    const checkIn = toIso(b.check_in || d.check_in), checkOut = toIso(b.check_out || d.check_out);
    if (!checkIn || !checkOut || checkOut <= checkIn) return res.status(400).json({ error: "The request has no valid dates" });

    let type = b.room_type_id ? (await db.prepare("SELECT * FROM room_types WHERE id = ? AND property_id = ?").get(b.room_type_id, r.property_id)) : null;
    if (!type && d.room) {
      type = (await db.prepare("SELECT * FROM room_types WHERE property_id = ?").all(r.property_id))
        .find((t) => d.room.toLowerCase().startsWith(t.name.toLowerCase().split(" (")[0]));
    }
    if (!type) return res.status(400).json({ error: "Choose a room type for this reservation" });

    const nights = Math.round((Date.parse(checkOut) - Date.parse(checkIn)) / 86400000);
    const rooms = Math.max(1, Math.min(30, Number(b.rooms) || Number(d.rooms) || 1));
    const rate = Number(b.nightly_rate) > 0 ? Number(b.nightly_rate) : type.base_rate;
    const adults = Math.max(1, Number(d.adults) || 1), children = Math.max(0, Number(d.children) || 0);
    const notesFor = (i) => [`Website request ${r.ref || ""}`.trim(), rooms > 1 ? `Room ${i} of ${rooms}` : "",
                   d.extras ? `Arrangements: ${d.extras}` : "", d.notes ? `Notes: ${d.notes}` : ""]
      .filter(Boolean).join(" · ");

    const tx = db.transaction(async () => {
      let guest = d.whatsapp ? (await db.prepare("SELECT id FROM guests WHERE replace(phone,' ','') = replace(?,' ','')").get(d.whatsapp)) : null;
      const guestId = guest ? guest.id : (await db.prepare(
        "INSERT INTO guests (full_name, email, phone, nationality, notes) VALUES (?, ?, ?, ?, ?)")
        .run(d.name || "Website guest", d.email || null, d.whatsapp || null, d.nationality || null, "From website request"))
        .lastInsertRowid;
      const made = [];
      for (let i = 1; i <= rooms; i++) {
        const code = reservationCode();
        const id = (await db.prepare(`
          INSERT INTO reservations (code, property_id, room_type_id, guest_id, check_in, check_out,
            adults, children, nightly_rate, total, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(code, r.property_id, type.id, guestId, checkIn, checkOut,
               i === 1 ? adults : 1, i === 1 ? children : 0, rate, rate * nights, notesFor(i))).lastInsertRowid;
        made.push({ id, code });
      }
      (await db.prepare("UPDATE website_requests SET status='handled', reservation_id=?, handled_by=? WHERE id=?")
        .run(made[0].id, req.user.name, r.id));
      return made;
    });
    const made = (await tx());
    (await logActivity(r.property_id, req.user.name, "booking_created", `From website request ${r.ref || ""} · ${d.name || ""}`));
    res.status(201).json({ ok: true, reservation_id: made[0].id, reservations: made,
      codes: made.map((x) => x.code), nights, nightly_rate: rate, total: rate * nights * made.length,
      room_type: type.name, check_in: checkIn, check_out: checkOut, guest_name: d.name || "",
      whatsapp: d.whatsapp || "", extras: d.extras || "" });
  });
}

module.exports = { REQUESTS_SCHEMA, registerRequestRoutes, fieldsFromLines, toIso };
