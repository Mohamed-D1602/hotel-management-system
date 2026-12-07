// Guest registration card (the paper "Reg. No." check-in form, online).
// One card per reservation. Fields are stored as JSON so the card layout can
// grow without schema changes; the registration number is sequential per property.
const { db, logActivity } = require("./db");
const { requireAuth } = require("./auth");

const REGISTRATION_SCHEMA = `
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

-- Copies of guests' photo ID (passport, national ID, ...). Kept per guest so a returning
-- guest's ID is on file; reservation_id records the stay it was taken for.
CREATE TABLE IF NOT EXISTS guest_documents (
  id INTEGER PRIMARY KEY,
  guest_id INTEGER NOT NULL REFERENCES guests(id),
  reservation_id INTEGER REFERENCES reservations(id),
  doc_type TEXT NOT NULL DEFAULT 'passport',
  side TEXT NOT NULL DEFAULT 'front',
  mime TEXT NOT NULL,
  data TEXT NOT NULL,
  bytes INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_guest_documents_guest ON guest_documents(guest_id);
`;

const DOC_TYPES = { passport: "Passport", national_id: "National ID", driving_licence: "Driving licence",
                    residence_permit: "Residence permit", other: "Other photo ID" };
const DOC_MIME = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const DOC_MAX_BYTES = 5 * 1024 * 1024;

// Fields the card accepts (anything else in the request is ignored).
const FIELDS = [
  "rooms_count", "pax", "room_no", "arrival_date", "arrival_time", "room_type",
  "departure_date", "departure_time", "room_rate", "guest_name", "sharer_name",
  "address", "company_name", "company_address", "email", "mobile", "nationality",
  "passport_no", "passport_issue", "profession", "visa_no", "visa_issue",
  "booked_by", "booker_email", "booker_contact", "reservation_date",
  "reservation_no", "advance_paid", "advance_receipt_no", "payment_method", "remarks",
];

async function loadReservation(id) {
  return (await db.prepare(`
    SELECT r.*, g.full_name AS guest_name, g.email AS guest_email, g.phone AS guest_phone,
           g.nationality AS guest_nationality, g.id_document AS guest_id_document,
           rm.number AS room_number, t.name AS room_type_name,
           p.name AS property_name, p.address AS property_address, p.currency
    FROM reservations r
    JOIN guests g ON g.id = r.guest_id
    JOIN room_types t ON t.id = r.room_type_id
    JOIN properties p ON p.id = r.property_id
    LEFT JOIN rooms rm ON rm.id = r.room_id
    WHERE r.id = ?`).get(id));
}

// Values taken from the reservation, used until the card is saved.
async function prefill(r) {
  const paid = (await db.prepare(
    "SELECT COALESCE(SUM(amount),0) AS s FROM payments WHERE reservation_id = ?").get(r.id)).s;
  const receipts = (await db.prepare(
    "SELECT reference FROM payments WHERE reservation_id = ? AND reference IS NOT NULL AND reference != '' ORDER BY paid_at")
    .all(r.id)).map((x) => x.reference).join(", ");
  const remarks = String(r.notes || "").split(" · ").filter((x) => !/^Website request|^Room \d+ of/.test(x)).join("\n");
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
    advance_receipt_no: receipts,
    payment_method: "cash",
    remarks,
  };
}

// A saved card wins, except for blanks that later facts can fill (payments taken after saving).
async function cardData(r, card) {
  const pre = await prefill(r);
  if (!card) return pre;
  const saved = JSON.parse(card.data);
  for (const k of ["advance_paid", "advance_receipt_no", "room_no"]) if (!saved[k] && pre[k]) saved[k] = pre[k];
  return { ...pre, ...saved };
}

// Staff-only access to ID copies. On Supabase, row-level security with no policies keeps the
// table closed to the public API keys; the app itself connects as the database owner.
async function protectDocuments() {
  if (db.isPostgres) await db.exec("ALTER TABLE guest_documents ENABLE ROW LEVEL SECURITY");
}

function registerRegistrationRoutes(app) {

  // ---------------- photo ID copies ----------------
  app.get("/api/reservations/:id/documents", requireAuth, async (req, res) => {
    const r = (await db.prepare("SELECT id, guest_id FROM reservations WHERE id = ?").get(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    res.json((await db.prepare(`
      SELECT id, reservation_id, doc_type, side, mime, bytes, uploaded_by, created_at
      FROM guest_documents WHERE guest_id = ? ORDER BY id DESC`).all(r.guest_id))
      .map((d) => ({ ...d, type_label: DOC_TYPES[d.doc_type] || d.doc_type, this_stay: d.reservation_id === r.id })));
  });

  app.post("/api/reservations/:id/documents", requireAuth, require("express").json({ limit: "8mb" }), async (req, res) => {
    const r = (await db.prepare("SELECT id, guest_id, property_id, code FROM reservations WHERE id = ?").get(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const b = req.body || {};
    const mime = String(b.mime || "");
    if (!DOC_MIME.includes(mime)) return res.status(400).json({ error: "Use a photo (JPG, PNG) or a PDF scan" });
    const data = String(b.data || "").replace(/^data:[^,]*,/, "");
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) return res.status(400).json({ error: "The file could not be read" });
    const bytes = Math.floor(data.replace(/\s/g, "").length * 3 / 4);
    if (!bytes) return res.status(400).json({ error: "The file is empty" });
    if (bytes > DOC_MAX_BYTES) return res.status(400).json({ error: "The file is too large (5 MB at most)" });
    const docType = DOC_TYPES[b.doc_type] ? b.doc_type : "other";
    const side = b.side === "back" ? "back" : "front";
    const id = (await db.prepare(`
      INSERT INTO guest_documents (guest_id, reservation_id, doc_type, side, mime, data, bytes, uploaded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(r.guest_id, r.id, docType, side, mime, data, bytes, req.user.name)).lastInsertRowid;
    (await logActivity(r.property_id, req.user.name, "id_copy_added", `${DOC_TYPES[docType]} (${side}) for ${r.code}`));
    res.status(201).json({ id });
  });

  app.get("/api/documents/:id/file", requireAuth, async (req, res) => {
    const d = (await db.prepare("SELECT mime, data FROM guest_documents WHERE id = ?").get(Number(req.params.id)));
    if (!d) return res.status(404).json({ error: "Document not found" });
    res.set("Content-Type", d.mime);
    res.set("Cache-Control", "private, no-store");
    res.set("Content-Disposition", "inline");
    res.send(Buffer.from(d.data, "base64"));
  });

  app.delete("/api/documents/:id", requireAuth, async (req, res) => {
    const d = (await db.prepare(`
      SELECT gd.id, gd.doc_type, gd.side, r.property_id, r.code FROM guest_documents gd
      LEFT JOIN reservations r ON r.id = gd.reservation_id WHERE gd.id = ?`).get(Number(req.params.id)));
    if (!d) return res.status(404).json({ error: "Document not found" });
    (await db.prepare("DELETE FROM guest_documents WHERE id = ?").run(d.id));
    if (d.property_id) (await logActivity(d.property_id, req.user.name, "id_copy_removed",
      `${DOC_TYPES[d.doc_type] || d.doc_type} (${d.side}) for ${d.code}`));
    res.json({ ok: true });
  });

  app.get("/api/reservations/:id/registration", requireAuth, async (req, res) => {
    const r = (await loadReservation(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const card = (await db.prepare("SELECT * FROM registration_cards WHERE reservation_id = ?").get(r.id));
    res.json({
      reservation: { id: r.id, code: r.code, status: r.status, property_name: r.property_name,
                     property_address: r.property_address },
      reg_no: card ? card.reg_no : null,
      saved: !!card,
      updated_at: card ? card.updated_at : null,
      data: await cardData(r, card),
    });
  });

  app.put("/api/reservations/:id/registration", requireAuth, async (req, res) => {
    const r = (await loadReservation(Number(req.params.id)));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const body = req.body || {};
    const data = {};
    FIELDS.forEach((f) => {
      if (body[f] !== undefined && body[f] !== null) data[f] = String(body[f]).slice(0, 500);
    });
    if (!data.guest_name || !data.guest_name.trim()) {
      return res.status(400).json({ error: "Guest name is required" });
    }

    const save = db.transaction(async () => {
      const existing = (await db.prepare(
        "SELECT * FROM registration_cards WHERE reservation_id = ?").get(r.id));
      if (existing) {
        (await db.prepare(`UPDATE registration_cards SET data = ?, updated_at = datetime('now')
                    WHERE id = ?`).run(JSON.stringify(data), existing.id));
        return existing.reg_no;
      }
      const next = (await db.prepare(
        "SELECT COALESCE(MAX(reg_no),0) + 1 AS n FROM registration_cards WHERE property_id = ?")
        .get(r.property_id)).n;
      (await db.prepare(`INSERT INTO registration_cards (reservation_id, property_id, reg_no, data, created_by)
                  VALUES (?, ?, ?, ?, ?)`)
        .run(r.id, r.property_id, next, JSON.stringify(data), req.user.name));
      return next;
    });
    // Two cards saved at the same moment could pick the same number: retry once or twice.
    let regNo;
    for (let attempt = 1; ; attempt++) {
      try { regNo = await save(); break; } catch (e) {
        const clash = e && (e.code === "23505" || /UNIQUE constraint failed/.test(e.message || ""));
        if (!clash || attempt >= 3) throw e;
      }
    }

    // Keep the guest profile up to date with what the card captured (fill gaps only).
    (await db.prepare(`
      UPDATE guests SET
        email = COALESCE(NULLIF(email, ''), ?),
        phone = COALESCE(NULLIF(phone, ''), ?),
        nationality = COALESCE(NULLIF(nationality, ''), ?),
        id_document = COALESCE(NULLIF(id_document, ''), ?)
      WHERE id = ?`).run(data.email || null, data.mobile || null, data.nationality || null,
                         data.passport_no || null, r.guest_id));

    (await logActivity(r.property_id, req.user.name, "registration_card",
      `Reg. No. ${String(regNo).padStart(5, "0")} · ${r.code} · ${data.guest_name}`));
    res.json({ ok: true, reg_no: regNo });
  });
}

module.exports = { protectDocuments, REGISTRATION_SCHEMA, registerRegistrationRoutes };
