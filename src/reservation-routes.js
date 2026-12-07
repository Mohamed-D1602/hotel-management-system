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
      SELECT r.id, r.number, r.floor, r.housekeeping, t.id AS room_type_id, t.name AS room_type_name,
             t.base_rate, t.capacity
      FROM rooms r JOIN room_types t ON t.id = r.room_type_id
      WHERE r.property_id = ? AND r.status != 'out_of_service'
        AND r.id NOT IN (
          SELECT room_id FROM reservations
          WHERE property_id = ? AND room_id IS NOT NULL AND ${OVERLAP_SQL}
        )
      ORDER BY t.base_rate, CASE r.housekeeping WHEN 'dirty' THEN 1 ELSE 0 END, LENGTH(r.number), r.number`)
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
    const prop = r ? (await db.prepare(
      "SELECT currency, fx_rate_sdg, bank_account_name, bank_account_number FROM properties WHERE id = ?").get(r.property_id)) : null;
    res.json({ payments, paid, total: r ? r.total : 0, balance: r ? r.total - paid : 0, property: prop });
  });

  app.post("/api/reservations/:id/payments", requireAuth, async (req, res) => {
    const r = (await getReservation(req.params.id));
    if (!r) return res.status(404).json({ error: "Reservation not found" });
    const b = req.body || {};
    const method = ["cash", "bank_transfer", "card", "other"].includes(b.method) ? b.method : "cash";
    const reference = String(b.reference || "").slice(0, 120);
    const given = Number(b.amount);
    if (!(given > 0)) return res.status(400).json({ error: "Amount must be greater than zero" });
    const prop = (await db.prepare("SELECT currency FROM properties WHERE id = ?").get(r.property_id));
    const base = prop.currency || "USD";
    const currency = ["USD", "SDG"].includes(b.currency) ? b.currency : base;
    let amount = given, rate = null;
    if (currency !== base) {
      rate = Number(b.fx_rate);
      if (!(rate > 0)) return res.status(400).json({ error: `Enter the exchange rate (${currency} per 1 ${base})` });
      amount = Math.round((given / rate) * 100) / 100;
      (await db.prepare("UPDATE properties SET fx_rate_sdg = ? WHERE id = ?").run(rate, r.property_id));
    }
    const id = (await db.prepare(`
      INSERT INTO payments (reservation_id, amount, method, reference, currency, amount_original, fx_rate)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(r.id, amount, method, reference, currency, given, rate)).lastInsertRowid;
    (await logActivity(r.property_id, req.user.name, "payment",
      `${given.toLocaleString()} ${currency}${rate ? ` (= ${amount} ${base} at ${rate})` : ""} received by ${method.replace("_", " ")} for ${r.code}`));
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
             p.phone AS property_phone, p.currency, p.bank_account_name, p.bank_account_number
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
      SELECT p.method, COALESCE(p.currency, pr.currency) AS currency, COUNT(*) AS count,
             SUM(p.amount) AS amount, SUM(COALESCE(p.amount_original, p.amount)) AS amount_original
      FROM payments p JOIN reservations r ON r.id = p.reservation_id
      JOIN properties pr ON pr.id = r.property_id
      WHERE r.property_id = ? AND substr(p.paid_at, 1, 10) BETWEEN ? AND ?
      GROUP BY p.method, COALESCE(p.currency, pr.currency) ORDER BY amount DESC`).all(pid, from, to));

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

    // Reservation rows with what the front desk needs at a glance.
    const RES_SELECT = `
      SELECT res.id, res.code, res.room_id, res.room_type_id, res.check_in, res.check_out,
             res.adults, res.children, res.nightly_rate, res.total, res.status, res.notes,
             g.full_name AS guest_name, g.phone AS guest_phone, t.name AS room_type_name,
             r.number AS room_number,
             COALESCE((SELECT SUM(amount) FROM payments WHERE reservation_id = res.id), 0) AS paid
      FROM reservations res
      JOIN guests g ON g.id = res.guest_id
      JOIN room_types t ON t.id = res.room_type_id
      LEFT JOIN rooms r ON r.id = res.room_id`;
    const withBalance = (rows) => rows.map((x) => ({ ...x, balance: Math.max(0, x.total - x.paid) }));

    const arrivals = withBalance(await db.prepare(`${RES_SELECT}
      WHERE res.property_id = ? AND res.check_in = ? AND res.status IN ('booked','checked_in')
      ORDER BY res.status DESC, g.full_name`).all(pid, today));

    const departures = withBalance(await db.prepare(`${RES_SELECT}
      WHERE res.property_id = ? AND res.check_out = ? AND res.status IN ('checked_in','checked_out')
      ORDER BY res.status, g.full_name`).all(pid, today));

    const inHouse = withBalance(await db.prepare(`${RES_SELECT}
      WHERE res.property_id = ? AND res.status = 'checked_in'
      ORDER BY LENGTH(r.number), r.number`).all(pid));

    const hk = await db.prepare(`
      SELECT
        SUM(CASE WHEN housekeeping = 'dirty' THEN 1 ELSE 0 END) AS dirty,
        SUM(CASE WHEN housekeeping = 'inspected' THEN 1 ELSE 0 END) AS inspected,
        SUM(CASE WHEN status = 'out_of_service' THEN 1 ELSE 0 END) AS out_of_service,
        SUM(CASE WHEN status = 'available' AND housekeeping != 'dirty' THEN 1 ELSE 0 END) AS ready
      FROM rooms WHERE property_id = ?`).get(pid);

    const collectedToday = (await db.prepare(`
      SELECT COALESCE(SUM(p.amount), 0) AS amount FROM payments p
      JOIN reservations r ON r.id = p.reservation_id
      WHERE r.property_id = ? AND substr(p.paid_at, 1, 10) = ?`).get(pid, today)).amount;

    const toCollect = inHouse.reduce((s, x) => s + x.balance, 0);

    const adr = inHouse.length
      ? Math.round(inHouse.reduce((s, x) => s + (x.nightly_rate || 0), 0) / inHouse.length) : 0;

    res.json({
      date: today,
      rooms: { total: totalRooms, occupied, available: totalRooms - occupied },
      occupancy_pct: totalRooms ? Math.round((occupied / totalRooms) * 100) : 0,
      adr,
      arrivals,
      departures,
      in_house: inHouse,
      housekeeping_dirty: hk.dirty || 0,
      housekeeping: { dirty: hk.dirty || 0, inspected: hk.inspected || 0,
                      out_of_service: hk.out_of_service || 0, ready: hk.ready || 0 },
      money: { collected_today: collectedToday, to_collect: toCollect },
    });
  });

  // ---------------- room board ----------------
  // Every room with what is happening in it today (guest, arriving, due out).
  app.get("/api/properties/:id/room-board", requireAuth, async (req, res) => {
    const pid = req.params.id;
    const today = new Date().toISOString().slice(0, 10);
    const rooms = await db.prepare(`
      SELECT r.id, r.number, r.floor, r.status, r.housekeeping, t.name AS room_type_name
      FROM rooms r JOIN room_types t ON t.id = r.room_type_id
      WHERE r.property_id = ? ORDER BY r.floor DESC, LENGTH(r.number), r.number`).all(pid);
    const stays = await db.prepare(`
      SELECT res.id, res.room_id, res.status, res.check_in, res.check_out, res.total, res.notes,
             g.full_name AS guest_name,
             COALESCE((SELECT SUM(amount) FROM payments WHERE reservation_id = res.id), 0) AS paid
      FROM reservations res JOIN guests g ON g.id = res.guest_id
      WHERE res.property_id = ? AND res.room_id IS NOT NULL
        AND (res.status = 'checked_in' OR (res.status = 'booked' AND res.check_in = ?))`).all(pid, today);
    const byRoom = {};
    for (const s of stays) {
      const entry = byRoom[s.room_id] || (byRoom[s.room_id] = {});
      if (s.status === "checked_in") entry.current = s; else entry.arriving = s;
    }
    const unassigned = await db.prepare(`
      SELECT res.id, res.check_in, res.check_out, g.full_name AS guest_name, t.name AS room_type_name
      FROM reservations res JOIN guests g ON g.id = res.guest_id JOIN room_types t ON t.id = res.room_type_id
      WHERE res.property_id = ? AND res.status = 'booked' AND res.check_in = ? AND res.room_id IS NULL
      ORDER BY g.full_name`).all(pid, today);
    res.json({
      date: today,
      unassigned_arrivals: unassigned,
      rooms: rooms.map((r) => {
        const e = byRoom[r.id] || {};
        const cur = e.current, arr = e.arriving;
        let state = "ready";
        if (r.status === "out_of_service") state = "out_of_order";
        else if (cur && cur.check_out <= today) state = "due_out";
        else if (cur) state = "occupied";
        else if (arr) state = "arriving";
        else if (r.housekeeping === "dirty") state = "dirty";
        return { ...r, state,
          guest_name: cur ? cur.guest_name : arr ? arr.guest_name : null,
          reservation_id: cur ? cur.id : arr ? arr.id : null,
          check_out: cur ? cur.check_out : arr ? arr.check_out : null,
          balance: cur ? Math.max(0, cur.total - cur.paid) : 0 };
      }),
    });
  });
}

module.exports = { registerReservationRoutes };
