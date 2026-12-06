// Guest registration card (the paper "Reg. No." check-in form, online).
// One card per reservation. Fields are stored as JSON so the card layout can
// grow without schema changes; the registration number is sequential per property.
const { db, logActivity } = require("./db");
const { requireAuth } = require("./auth");

db.exec(`
CREATE TABLE IF NOT EXISTS registration_cards (
  id INTEGER PRIMARY KEY,
  reservation_id INTEGER NOT NULL UNIQUE REFERENCES reservations(id),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  reg_no INTEGER NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(property_id, reg_no)
);
`);

// Fields the card accepts (anything else in the request is ignored).
const FIELDS = [
  "rooms_count", "pax", "room_no", "arrival_date", "arrival_time", "room_type",
  "departure_date", "departure_time", "room_rate", "guest_name", "sharer_name",
  "address", "company_name", "company_address", "email", "mobile", "nationality",
  "passport_no", "passport_issue", "profession", "visa_no", "visa_issue",
  "booked_by", "booker_email", "booker_contact", "reservation_date",
  "reservation_no", "advance_paid", "advance_receipt_no", "payment_method", "remarks",
];

function loadReservation(id) {
  return db.prepare(`
    SELECT r.*, g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone,
           g.nationality AS guest_nationality, g.id_document AS guest_id_document,
           rm.number AS room_number, t.name AS room_type_name,
           p.name AS property_name, p.address AS property_address, p.currency
    FROM reservations r
    JOIN guests g ON g.id = r.guest_id
    JOIN room_types t ON t.id = r.room_type_id
    JOIN properties p ON p.id = r.property_id
    LEFT JOIN rooms rm ON rm.id = r.room_id
    WHERE r.id = ?`).get(id);
}

// Values taken from the reservation, used until the card is saved.
function prefill(r) {
  const paid = db.prepare(
    "SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE reservation_id = ?").get(r.id).s;
  return {
    rooms_count: "1",
    pax: String((r.adults || 0) + (r.children || 0)),
    room_no: r.room_number || "",
    arrival_date: r.check_in,
    arrival_time: "",
    room_type: r.room_type_name,
    departure_date: r.check_out,
    departure_time: "12:00",
    room_rate: r.nightly_rate ? `${r.nightly_rate} ${r.currency}` : "",
    guest_name: r.guest_name || "",
    email: r.guest_email || "",
    mobile: r.guest_phone || "",
    nationality: r.guest_nationality || "",
    passport_no: r.guest_id_document || "",
    reservation_date: (r.created_at || "").slice(0, 10),
    reservation_no: r.code,
    advance_paid: paid ? `${paid} ${r.currency}` : "",
    payment_method: "cash",
  };
}

function registerRegistrationRoutes(app) {
  app.get("/api/reservations/:id/registration", requireAuth, (req, res) => {
    const r = loadReservation(Number(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const card = db.prepare("SELECT * FROM registration_cards WHERE reservation_id = ?").get(r.id);
    res.json({
      reservation: { id: r.id, code: r.code, status: r.status, property_name: r.property_name,
                     property_address: r.property_address },
      reg_no: card ? card.reg_no : null,
      saved: !!card,
      updated_at: card ? card.updated_at : null,
      data: card ? { ...prefill(r), ...JSON.parse(card.data) } : prefill(r),
    });
  });

  app.put("/api/reservations/:id/registration", requireAuth, (req, res) => {
    const r = loadReservation(Number(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const body = req.body || {};
    const data = {};
    FIELDS.forEach((f) => {
      if (body[f] !== undefined && body[f] !== null) data[f] = String(body[f]).slice(0, 500);
    });
    if (!data.guest_name || !data.guest_name.trim()) {
      return res.status(400).json({ error: "Guest name is required" });
    }

    const save = db.transaction(() => {
      const existing = db.prepare(
        "SELECT * FROM registration_cards WHERE reservation_id = ?").get(r.id);
      if (existing) {
        db.prepare(`UPDATE registration_cards SET data = ?, updated_at = datetime('now')
                    WHERE id = ?`).run(JSON.stringify(data), existing.id);
        return existing.reg_no;
      }
      const next = db.prepare(
        "SELECT COALESCE(MAX(reg_no),0) + 1 AS n FROM registration_cards WHERE property_id = ?")
        .get(r.property_id).n;
      db.prepare(`INSERT INTO registration_cards (reservation_id, property_id, reg_no, data, created_by)
                  VALUES (?, ?, ?, ?, ?)`)
        .run(r.id, r.property_id, next, JSON.stringify(data), req.user.name);
      return next;
    });
    const regNo = save();

    // Keep the guest profile up to date with what the card captured (fill gaps only).
    db.prepare(`
      UPDATE guests SET
        email = COALESCE(NULLIF(email, ''), ?),
        phone = COALESCE(NULLIF(phone, ''), ?),
        nationality = COALESCE(NULLIF(nationality, ''), ?),
        id_document = COALESCE(NULLIF(id_document, ''), ?)
      WHERE id = ?`).run(data.email || null, data.mobile || null, data.nationality || null,
                         data.passport_no || null, r.guest_id);

    logActivity(r.property_id, req.user.name, "registration_card",
      `Reg. No. ${String(regNo).padStart(5, "0")} · ${r.code} · ${data.guest_name}`);
    res.json({ ok: true, reg_no: regNo });
  });
}

module.exports = { registerRegistrationRoutes };
