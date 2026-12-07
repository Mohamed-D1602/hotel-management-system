// Reservations, availability, check-in / check-out, payments, dashboard.
const { db, reservationCode, logActivity } = require("./db");
const { requireAuth } = require("./auth");

const OVERLAP_SQL = `
  status IN ('booked','checked_in')
  AND check_in < ?   -- existing starts before requested check-out
  AND check_out > ?  -- existing ends after requested check-in
`;

function nightsBetween(checkIn, checkOut) {
  const a = new Date(checkIn + "T00:00:00Z");
  const b = new Date(checkOut + "T00:00:00Z");
  return Math.round((b - a) / 86400000);
}

function isDate(s) {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function registerReservationRoutes(app) {
  // ---------------- availability ----------------
  // Rooms of a property free for [check_in, check_out), grouped by type.
  app.get("/api/properties/:id/availability", requireAuth, async (req, res) => {
    const { check_in, check_out } = req.query;
    if (!isDate(check_in) || !isDate(check_out) || check_out <= check_in) {
      return res.status(400).json({ error: "Provide valid check_in and check_out dates (check_out after check_in)" });
    }
    const rooms = (await db.prepare(`
      SELECT r.id, r.number, r.floor, t.id AS room_type_id, t.name AS room_type_name,
             t.base_rate, t.capacity
      FROM rooms r JOIN room_types t ON t.id = r.room_type_id
      WHERE r.property_id = ? AND r.status != 'out_of_service'
        AND r.id NOT IN (
          SELECT room_id FROM reservations
          WHERE property_id = ? AND room_id IS NOT NULL AND ${OVERLAP_SQL}
        )
      ORDER BY t.base_rate, LENGTH(r.number), r.number`)
      .all(req.params.id, req.params.id, check_out, check_in));
    res.json({ nights: nightsBetween(check_in, check_out), rooms });
  });

  // ---------------- reservations ----------------
  app.get("/api/properties/:id/reservations", requireAuth, async (req, res) => {
    const { status, date } = req.query;
    let sql = `
      SELECT res.*, g.full_name AS guest_name, g.phone AS guest_phone,
             r.number AS room_number, t.name AS room_type_name
      FROM reservations res
      JOIN guests g ON g.id = res.guest_id
      JOIN room_types t ON t.id = res.room_type_id
      LEFT JOIN rooms r ON r.id = res.room_id
      WHERE res.property_id = ?`;
    const params = [req.params.id];
    if (status) { sql += " AND res.status = ?"; params.push(status); }
    if (isDate(date)) { sql += " AND res.check_in <= ? AND res.check_out >= ?"; params.push(date, date); }
    sql += " ORDER BY res.check_in DESC, res.id DESC LIMIT 200";
    res.json((await db.prepare(sql).all(...params)));
  });

  app.post("/api/properties/:id/reservations", requireAuth, async (req, res) => {
    const propertyId = Number(req.params.id);
    const { guest_id, room_id = null, room_type_id, check_in, check_out,
            adults = 1, children = 0, nightly_rate = null, notes = "" } = req.body || {};

    if (!guest_id || !room_type_id) {
      return res.status(400).json({ error: "Guest and room type are required" });
    }
    if (!isDate(check_in) || !isDate(check_out) || check_out <= check_in) {
      return res.status(400).json({ error: "Check-out must be after check-in (YYYY-MM-DD)" });
    }

    if (room_id) {
      const clash = (await db.prepare(`
        SELECT COUNT(*) AS n FROM reservations
        WHERE room_id = ? AND ${OVERLAP_SQL}`)
        .get(room_id, check_out, check_in)).n;
      if (clash > 0) {
        return res.status(409).json({ error: "That room is already booked for those dates" });
      }
    }

    const type = (await db.prepare("SELECT * FROM room_types WHERE id = ?").get(room_type_id));
    if (!type) return res.status(400).json({ error: "Room type not found" });

    const rate = nightly_rate ?? type.base_rate;
    const nights = nightsBetween(check_in, check_out);
    const id = (await db.prepare(`
      INSERT INTO reservations
        (code, property_id, room_id, room_type_id, guest_id, check_in, check_out,
         adults, children, nightly_rate, total, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(reservationCode(), propertyId, room_id, room_type_id, guest_id,
           check_in, check_out, adults, children, rate, rate * nights, notes))
      .lastInsertRowid;
    const guest = (await db.prepare("SELECT full_name FROM guests WHERE id = ?").get(guest_id));
    (await logActivity(propertyId, req.user.name, "booking_created",
      `${guest?.full_name || "Guest"} · ${check_in} → ${check_out} · ${type.name}`));
    res.status(201).json({ id, nights, total: rate * nights });
  });

  async function getReservation(id) {
    return (await db.prepare("SELECT * FROM reservations WHERE id = ?").get(id));
  }

  app.post("/api/reservations/:id/check-in", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    if (r.status !== "booked") {
      return res.status(400).json({ error: `Cannot check in a reservation that is ${r.status}` });
    }
    const roomId = req.body?.room_id ?? r.room_id;
    if (!roomId) return res.status(400).json({ error: "Assign a room before check-in" });

    const clash = (await db.prepare(`
      SELECT COUNT(*) AS n FROM reservations
      WHERE room_id = ? AND id != ? AND ${OVERLAP_SQL}`)
      .get(roomId, r.id, r.check_out, r.check_in)).n;
    if (clash > 0) return res.status(409).json({ error: "That room is taken for these dates" });

    const tx = db.transaction(async () => {
      (await db.prepare("UPDATE reservations SET status='checked_in', room_id=? WHERE id=?")
        .run(roomId, r.id));
      (await db.prepare("UPDATE rooms SET status='occupied' WHERE id=?").run(roomId));
    });
    (await tx());
    (await logActivity(r.property_id, req.user.name, "check_in", `Reservation ${r.code}`));
    res.json({ ok: true });
  });

  app.post("/api/reservations/:id/check-out", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    if (r.status !== "checked_in") {
      return res.status(400).json({ error: "Only checked-in reservations can be checked out" });
    }
    const tx = db.transaction(async () => {
      (await db.prepare("UPDATE reservations SET status='checked_out' WHERE id=?").run(r.id));
      if (r.room_id) {
        (await db.prepare("UPDATE rooms SET status='available', housekeeping='dirty' WHERE id=?")
          .run(r.room_id));
      }
    });
    (await tx());
    (await logActivity(r.property_id, req.user.name, "check_out", `Reservation ${r.code}`));
    res.json({ ok: true });
  });

  app.post("/api/reservations/:id/cancel", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    if (["checked_out", "cancelled"].includes(r.status)) {
      return res.status(400).json({ error: `Reservation is already ${r.status}` });
    }
    const tx = db.transaction(async () => {
      (await db.prepare("UPDATE reservations SET status='cancelled' WHERE id=?").run(r.id));
      if (r.status === "checked_in" && r.room_id) {
        (await db.prepare("UPDATE rooms SET status='available', housekeeping='dirty' WHERE id=?")
          .run(r.room_id));
      }
    });
    (await tx());
    (await logActivity(r.property_id, req.user.name, "cancelled", `Reservation ${r.code}`));
    res.json({ ok: true });
  });

  // ---------------- payments ----------------
  app.get("/api/reservations/:id/payments", requireAuth, async (req, res) => {
    const payments = (await db.prepare(
      "SELECT * FROM payments WHERE reservation_id = ? ORDER BY paid_at"
    ).all(req.params.id));
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    const r = (await getReservation(req.params.id));
    res.json({ payments, paid, total: r ? r.total : 0, balance: r ? r.total - paid : 0 });
  });

  app.post("/api/reservations/:id/payments", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const { amount, method = "cash", reference = "" } = req.body || {};
    if (!amount || amount <= 0) return res.status(400).json({ error: "Amount must be greater than zero" });
    const id = (await db.prepare(`
      INSERT INTO payments (reservation_id, amount, method, reference)
      VALUES (?, ?, ?, ?)`)
      .run(r.id, amount, method, reference)).lastInsertRowid;
    (await logActivity(r.property_id, req.user.name, "payment",
      `${amount} received (${method}) for ${r.code}`));
    res.status(201).json({ id });
  });

  // ---------------- edit reservation ----------------
  app.put("/api/reservations/:id", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    if (["cancelled", "checked_out", "no_show"].includes(r.status)) {
      return res.status(400).json({ error: `Cannot edit a ${r.status.replace("_", "-")} reservation` });
    }
    const { check_in = r.check_in, check_out = r.check_out,
            nightly_rate = r.nightly_rate, notes = r.notes,
            room_id = r.room_id, adults = r.adults, children = r.children } = req.body || {};
    if (!isDate(check_in) || !isDate(check_out) || check_out <= check_in) {
      return res.status(400).json({ error: "Check-out must be after check-in" });
    }
    if (room_id) {
      const clash = (await db.prepare(`
        SELECT COUNT(*) AS n FROM reservations
        WHERE room_id = ? AND id != ? AND ${OVERLAP_SQL}`)
        .get(room_id, r.id, check_out, check_in)).n;
      if (clash > 0) return res.status(409).json({ error: "That room is booked for the new dates" });
    }
    const nights = nightsBetween(check_in, check_out);
    (await db.prepare(`
      UPDATE reservations SET check_in=?, check_out=?, nightly_rate=?, total=?,
        notes=?, room_id=?, adults=?, children=? WHERE id=?`)
      .run(check_in, check_out, nightly_rate, nightly_rate * nights,
           notes, room_id, adults, children, r.id));
    (await logActivity(r.property_id, req.user.name, "booking_updated",
      `${r.code} · ${check_in} → ${check_out} @ ${nightly_rate}/night`));
    res.json({ ok: true, nights, total: nightly_rate * nights });
  });

  // ---------------- no-show ----------------
  app.post("/api/reservations/:id/no-show", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    if (r.status !== "booked") {
      return res.status(400).json({ error: "Only booked reservations can be marked no-show" });
    }
    (await db.prepare("UPDATE reservations SET status='no_show' WHERE id=?").run(r.id));
    (await logActivity(r.property_id, req.user.name, "no_show", `Reservation ${r.code}`));
    res.json({ ok: true });
  });

  // ---------------- folio (for invoice printing) ----------------
  app.get("/api/reservations/:id/folio", requireAuth, async (req, res) => {
    const folio = (await db.prepare(`
      SELECT res.*, g.full_name AS guest_name, g.phone AS guest_phone, g.email AS guest_email,
             t.name AS room_type_name, rm.number AS room_number,
             p.name AS property_name, p.address AS property_address,
             p.phone AS property_phone, p.currency
      FROM reservations res
      JOIN guests g ON g.id = res.guest_id
      JOIN room_types t ON t.id = res.room_type_id
      JOIN properties p ON p.id = res.property_id
      LEFT JOIN rooms rm ON rm.id = res.room_id
      WHERE res.id = ?`).get(req.params.id));
    if (!folio) return res.status(404).json({ error: "Reservation not found" });
    const payments = (await db.prepare(
      "SELECT * FROM payments WHERE reservation_id = ? ORDER BY paid_at").all(folio.id));
    const paid = payments.reduce((s, p) => s + p.amount, 0);
    res.json({ ...folio, nights: nightsBetween(folio.check_in, folio.check_out),
               payments, paid, balance: folio.total - paid });
  });

  // ---------------- accounts / reports ----------------
  app.get("/api/properties/:id/reports/summary", requireAuth, async (req, res) => {
    const pid = req.params.id;
    const from = isDate(req.query.from) ? req.query.from : "0000-01-01";
    const to = isDate(req.query.to) ? req.query.to : "9999-12-31";

    const byMethod = (await db.prepare(`
      SELECT p.method, COUNT(*) AS count, SUM(p.amount) AS amount
      FROM payments p JOIN reservations r ON r.id = p.reservation_id
      WHERE r.property_id = ? AND substr(p.paid_at, 1, 10) BETWEEN ? AND ?
      GROUP BY p.method ORDER BY amount DESC`).all(pid, from, to));

    const totals = (await db.prepare(`
      SELECT COUNT(*) AS count, COALESCE(SUM(p.amount),0) AS amount
      FROM payments p JOIN reservations r ON r.id = p.reservation_id
      WHERE r.property_id = ? AND substr(p.paid_at, 1, 10) BETWEEN ? AND ?`).get(pid, from, to));

    const bookedRevenue = (await db.prepare(`
      SELECT COALESCE(SUM(total),0) AS amount, COUNT(*) AS count
      FROM reservations
      WHERE property_id = ? AND status != 'cancelled'
        AND check_in BETWEEN ? AND ?`).get(pid, from, to));

    const outstanding = (await db.prepare(`
      SELECT r.id, r.code, g.full_name AS guest_name, r.check_in, r.check_out,
             r.status, r.total,
             COALESCE((SELECT SUM(amount) FROM payments WHERE reservation_id = r.id), 0) AS paid
      FROM reservations r JOIN guests g ON g.id = r.guest_id
      WHERE r.property_id = ? AND r.status IN ('booked','checked_in','checked_out')
        AND r.total > COALESCE((SELECT SUM(amount) FROM payments WHERE reservation_id = r.id), 0)
      ORDER BY r.check_in DESC LIMIT 100`).all(pid));

    res.json({
      from, to,
      collected: totals,
      booked_revenue: bookedRevenue,
      by_method: byMethod,
      outstanding: outstanding.map((o) => ({ ...o, balance: o.total - o.paid })),
      outstanding_total: outstanding.reduce((s, o) => s + (o.total - o.paid), 0),
    });
  });

  // ---------------- activity log ----------------
  app.get("/api/properties/:id/activity", requireAuth, async (req, res) => {
    res.json((await db.prepare(`
      SELECT * FROM activity_log WHERE property_id = ?
      ORDER BY id DESC LIMIT 150`).all(req.params.id)));
  });

  // ---------------- dashboard ----------------
  app.get("/api/properties/:id/dashboard", requireAuth, async (req, res) => {
    const pid = req.params.id;
    const today = req.query.date && isDate(req.query.date)
      ? req.query.date
      : new Date().toISOString().slice(0, 10);

    const totalRooms = (await db.prepare(
      "SELECT COUNT(*) AS n FROM rooms WHERE property_id = ? AND status != 'out_of_service'"
    ).get(pid)).n;
    const occupied = (await db.prepare(
      "SELECT COUNT(*) AS n FROM rooms WHERE property_id = ? AND status = 'occupied'"
    ).get(pid)).n;

    const arrivals = (await db.prepare(`
      SELECT res.id, res.code, g.full_name AS guest_name, t.name AS room_type_name,
             r.number AS room_number, res.status
      FROM reservations res
      JOIN guests g ON g.id = res.guest_id
      JOIN room_types t ON t.id = res.room_type_id
      LEFT JOIN rooms r ON r.id = res.room_id
      WHERE res.property_id = ? AND res.check_in = ? AND res.status IN ('booked','checked_in')
      ORDER BY g.full_name`).all(pid, today));

    const departures = (await db.prepare(`
      SELECT res.id, res.code, g.full_name AS guest_name, t.name AS room_type_name,
             r.number AS room_number, res.status
      FROM reservations res
      JOIN guests g ON g.id = res.guest_id
      JOIN room_types t ON t.id = res.room_type_id
      LEFT JOIN rooms r ON r.id = res.room_id
      WHERE res.property_id = ? AND res.check_out = ? AND res.status IN ('checked_in','checked_out')
      ORDER BY g.full_name`).all(pid, today));

    const dirty = (await db.prepare(
      "SELECT COUNT(*) AS n FROM rooms WHERE property_id = ? AND housekeeping = 'dirty'"
    ).get(pid)).n;

    res.json({
      date: today,
      rooms: { total: totalRooms, occupied, available: totalRooms - occupied },
      occupancy_pct: totalRooms ? Math.round((occupied / totalRooms) * 100) : 0,
      arrivals,
      departures,
      housekeeping_dirty: dirty,
    });
  });
}

module.exports = { registerReservationRoutes };
