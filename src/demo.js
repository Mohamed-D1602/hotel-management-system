// Demo mode (DEMO_MODE=1): fills a fresh database with fictional sample data so
// hotel management can try the system. Nothing here is real guest data.
// The data is created once per fresh database; on free hosting the database is
// recreated on every restart, so the demo resets itself.
const crypto = require("crypto");
const { db, hashPassword, reservationCode, logActivity } = require("./db");

const DEMO_USERS = [
  { name: "Demo Manager", email: "manager@kanon.demo", role: "manager" },
  { name: "Demo Front Desk", email: "frontdesk@kanon.demo", role: "staff" },
];
const DEMO_PASSWORD = "KanonDemo2026";

const isDemo = () => process.env.DEMO_MODE === "1" || process.env.DEMO_MODE === "true";

const GUESTS = [
  ["Amira Hassan", "Sudanese"], ["Omar Abdelrahman", "Sudanese"], ["Fatima Elnour", "Sudanese"],
  ["Daniel Okafor", "Nigerian"], ["Sarah Mitchell", "British"], ["Yusuf Al-Amin", "Egyptian"],
  ["Hana Ibrahim", "Sudanese"], ["Mohammed Saeed", "Saudi"], ["Claire Dubois", "French"],
  ["Tariq Osman", "Sudanese"], ["Grace Wanjiru", "Kenyan"], ["Khalid Mansour", "Qatari"],
  ["Mariam Babiker", "Sudanese"], ["Lukas Weber", "German"], ["Nadia Farouk", "Egyptian"],
  ["Samuel Tesfaye", "Ethiopian"], ["Layla Hamid", "Emirati"], ["Ahmed Elsheikh", "Sudanese"],
  ["Rania Kamal", "Jordanian"], ["James Carter", "American"], ["Huda Mahjoub", "Sudanese"],
  ["Ali Yousif", "Sudanese"], ["Elena Rossi", "Italian"], ["Ibrahim Musa", "Chadian"],
];
const COMPANIES = ["", "", "", "UN Development Programme (demo)", "Embassy delegation (demo)",
                   "Nile Engineering Ltd (demo)", "", "Red Sea Trading Co. (demo)"];

async function seedDemo() {
  if (!isDemo()) return;

  // Demo staff accounts (also on an existing demo database, in case they were removed)
  const upsertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)
    ON CONFLICT(email) DO NOTHING`);
  for (const u of DEMO_USERS) await upsertUser.run(u.name, u.email, hashPassword(DEMO_PASSWORD), u.role);

  // The admin account must not keep the public default password in a shared demo.
  if (!process.env.ADMIN_PASSWORD) {
    (await db.prepare("UPDATE users SET password_hash = ? WHERE email = 'admin@kanon.example'")
      .run(hashPassword(crypto.randomBytes(24).toString("hex"))));
  }

  if ((await db.prepare("SELECT COUNT(*) AS n FROM guests").get()).n > 0) return; // already seeded

  const property = (await db.prepare("SELECT * FROM properties WHERE name = 'Kanon Hotel Khartoum'").get());
  if (!property) return;
  const types = (await db.prepare("SELECT * FROM room_types WHERE property_id = ? AND base_rate > 0").all(property.id));
  const roomsByType = {};
  (await db.prepare("SELECT * FROM rooms WHERE property_id = ? ORDER BY number").all(property.id))
    .forEach((r) => (roomsByType[r.room_type_id] ||= []).push(r));

  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  let n = 0;
  const pick = (arr) => arr[n++ % arr.length];

  const insertGuest = db.prepare(`
    INSERT INTO guests (full_name, email, phone, nationality, id_document, notes)
    VALUES (?, ?, ?, ?, ?, ?)`);
  const guestIds = [];
  for (const [i, [name, nat]] of GUESTS.entries()) guestIds.push((await insertGuest.run(
    name, `${name.split(" ")[0].toLowerCase()}@example.com`,
    `+249 91 ${String(200 + i * 13).padStart(3, "0")} ${String(1000 + i * 377).slice(-4)}`,
    nat, `DEMO${String(100000 + i * 7919).slice(0, 6)}`, "Fictional demo guest")).lastInsertRowid);

  const insertRes = db.prepare(`
    INSERT INTO reservations (code, property_id, room_id, room_type_id, guest_id, check_in, check_out,
      adults, children, nightly_rate, total, status, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', ?))`);
  const insertPay = db.prepare(`
    INSERT INTO payments (reservation_id, amount, method, reference, paid_at)
    VALUES (?, ?, ?, ?, datetime('now', ?))`);
  const usedRooms = new Set();
  const freeRoom = (typeId) => {
    const r = (roomsByType[typeId] || []).find((x) => !usedRooms.has(x.id));
    if (r) usedRooms.add(r.id);
    return r;
  };

  // [guest index, type index, check-in offset, nights, status, payment share, note]
  const plan = [
    // Stayed last week
    [0, 0, -9, 3, "checked_out", 1, ""], [1, 1, -8, 4, "checked_out", 1, "Company invoice"],
    [2, 4, -7, 2, "checked_out", 1, ""], [3, 3, -6, 5, "checked_out", 1, "Airport pick-up arranged"],
    [4, 1, -5, 3, "checked_out", 1, ""], [5, 5, -4, 2, "checked_out", 1, "Late check-out 14:00"],
    // In the hotel now
    [6, 1, -3, 6, "checked_in", 0.5, "Delegation stay"], [7, 5, -2, 4, "checked_in", 1, "VIP, city view"],
    [8, 0, -2, 5, "checked_in", 0, "Pays on departure"], [9, 1, -1, 3, "checked_in", 0.3, ""],
    [10, 4, -1, 7, "checked_in", 0.5, "UN mission (demo)"], [11, 3, -1, 2, "checked_in", 1, ""],
    [12, 2, 0, 3, "checked_in", 0, "Early check-in"], [13, 1, -4, 10, "checked_in", 0.5, "Long stay, weekly invoice"],
    // Arriving today
    [14, 0, 0, 2, "booked", 0, "Online booking"], [15, 1, 0, 3, "booked", 0.3, "Airport pick-up 22:40"],
    [16, 5, 0, 1, "booked", 0, ""],
    // Coming soon
    [17, 1, 1, 4, "booked", 0, "Online booking"], [18, 3, 2, 3, "booked", 0, ""],
    [19, 4, 3, 5, "booked", 0.5, "Conference attendee"], [20, 0, 5, 2, "booked", 0, ""],
    [21, 1, 7, 6, "booked", 0, "Delegation (3 rooms)"], [22, 5, 10, 3, "booked", 0, "Honeymoon"],
    // Didn't happen
    [23, 0, -2, 2, "no_show", 0, ""], [2, 1, 4, 2, "cancelled", 0, "Cancelled by guest"],
  ];

  const methods = ["cash", "card", "bank_transfer", "cash", "mobile_money"];
  const tx = db.transaction(async () => {
    for (const [i, [gi, ti, inOff, nights, status, paidShare, note]] of plan.entries()) {
      const type = types[ti % types.length];
      const room = ["checked_in", "checked_out"].includes(status) || (status === "booked" && inOff === 0)
        ? freeRoom(type.id) : null;
      const total = type.base_rate * nights;
      const createdOffset = `${Math.min(inOff, 0) - 7 - (i % 5)} days`;
      const resId = (await insertRes.run(reservationCode() + i, property.id, room ? room.id : null, type.id,
        guestIds[gi], day(inOff), day(inOff + nights), i % 3 === 0 ? 2 : 1, i % 7 === 0 ? 1 : 0,
        type.base_rate, total, status, note, createdOffset)).lastInsertRowid;

      if (paidShare > 0) {
        (await insertPay.run(resId, Math.round(total * paidShare), methods[i % methods.length],
          `DEMO-RCPT-${1000 + i}`, `${Math.min(inOff, 0)} days`));
      }
      if (status === "checked_in" && room) (await db.prepare("UPDATE rooms SET status = 'occupied' WHERE id = ?").run(room.id));
      if (status === "checked_out" && room && inOff + nights >= -1)
        (await db.prepare("UPDATE rooms SET housekeeping = 'dirty' WHERE id = ?").run(room.id));
    }

    // A few room states for the housekeeping board
    const all = (await db.prepare("SELECT id FROM rooms WHERE property_id = ? AND status = 'available'").all(property.id));
    for (const r of all.slice(0, 4)) await db.prepare("UPDATE rooms SET housekeeping = 'dirty' WHERE id = ?").run(r.id);
    for (const r of all.slice(4, 7)) await db.prepare("UPDATE rooms SET housekeeping = 'inspected' WHERE id = ?").run(r.id);
    if (all[8]) (await db.prepare("UPDATE rooms SET status = 'out_of_service' WHERE id = ?").run(all[8].id));

    // Registration cards for guests already in the hotel
    const hasCards = true; // registration_cards is created with the main schema
    if (hasCards) {
      let regNo = 0;
      const cardRows = (await db.prepare(`
        SELECT r.*, g.full_name, g.email, g.phone, g.nationality, g.id_document, t.name AS type_name, rm.number
        FROM reservations r JOIN guests g ON g.id = r.guest_id JOIN room_types t ON t.id = r.room_type_id
        LEFT JOIN rooms rm ON rm.id = r.room_id
        WHERE r.property_id = ? AND r.status IN ('checked_in','checked_out') ORDER BY r.check_in`)
        .all(property.id));
      for (const [i, r] of cardRows.entries()) {
          regNo += 1;
          const data = {
            rooms_count: "1", pax: String(r.adults + r.children), room_no: r.number || "",
            arrival_date: r.check_in, arrival_time: ["14:10", "16:45", "11:30", "20:05"][i % 4],
            room_type: r.type_name, departure_date: r.check_out, departure_time: "12:00",
            room_rate: `${r.nightly_rate} USD`, guest_name: r.full_name, email: r.email, mobile: r.phone,
            nationality: r.nationality, passport_no: r.id_document, passport_issue: "Khartoum, 2022",
            profession: ["Engineer", "Diplomat", "Consultant", "Business owner", "Doctor"][i % 5],
            company_name: COMPANIES[i % COMPANIES.length], reservation_no: r.code,
            reservation_date: (r.created_at || "").slice(0, 10),
            payment_method: i % 3 === 0 ? "company_account" : i % 3 === 1 ? "cash" : "credit_card",
            remarks: r.notes || "",
          };
          (await db.prepare(`INSERT INTO registration_cards (reservation_id, property_id, reg_no, data, created_by)
                      VALUES (?, ?, ?, ?, 'Demo Front Desk')`).run(r.id, property.id, regNo, JSON.stringify(data)));
      }
    }
  });
  (await tx());

  for (const [who, act, details] of [["Demo Front Desk", "check_in", "Morning arrivals checked in"],
    ["Online guest", "booking_created", "Booking from the website"],
    ["Demo Manager", "payment", "Company payment recorded"]]) {
    await logActivity(property.id, who, act, details);
  }

  console.log("Demo mode: sample data loaded. Logins: " +
    DEMO_USERS.map((u) => u.email).join(", ") + " / " + DEMO_PASSWORD);
}

function registerDemoRoutes(app) {
  // Tells the staff login page whether to show the demo logins.
  app.get("/api/public/demo", (req, res) => {
    if (!isDemo()) return res.json({ demo: false });
    res.json({ demo: true, password: DEMO_PASSWORD,
               users: DEMO_USERS.map((u) => ({ email: u.email, role: u.role })) });
  });
}

module.exports = { seedDemo, registerDemoRoutes, isDemo };
