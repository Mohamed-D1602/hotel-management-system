// Booking request: builds a WhatsApp message to the reservations number.
// Works on any static host (GitHub Pages) — no server needed.
(function () {
  const HOTEL_WHATSAPP = (window.KANON_CONTACT ? window.KANON_CONTACT.whatsapp : "+249 91 239 0666").replace(/\D/g, ""); // set in contact.js

  // Kanon Hotel Khartoum rate card, USD per room per night, inclusive of service & taxes.
  const ROOMS = [
    { name: "Single Room", rate: 200 },
    { name: "Deluxe Room", rate: 220 },
    { name: "Superior Single", rate: 250 },
    { name: "Executive Twin", rate: 250 },
    { name: "Superior Double", rate: 270 },
    { name: "11th Floor Deluxe (city views)", rate: 300 },
    { name: "Kanon Suites (37th Street wing)", rate: 0 },
    { name: "Not sure, please advise", rate: 0 },
  ];

  const $ = (s) => document.querySelector(s);
  const form = $("#req-form");
  const DAY = 86400000;
  const iso = (d) => d.toISOString().slice(0, 10);
  const nice = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  // Room list
  $("#f-room").innerHTML = ROOMS.map((r, i) =>
    `<option value="${i}">${r.name}${r.rate ? ` · $${r.rate}` : ""}</option>`).join("");

  // Defaults and values passed from the home page search
  const q = new URLSearchParams(location.search);
  const today = iso(new Date());
  $("#f-in").min = today;
  $("#f-in").value = q.get("check_in") && q.get("check_in") >= today ? q.get("check_in") : today;
  const out = q.get("check_out");
  $("#f-out").value = out && out > $("#f-in").value ? out : iso(new Date(Date.parse($("#f-in").value) + DAY));
  $("#f-out").min = iso(new Date(Date.parse($("#f-in").value) + DAY));
  if (q.get("guests")) $("#f-adults").value = Math.max(1, Number(q.get("guests")) || 2);
  if (q.get("room")) {
    const i = ROOMS.findIndex((r) => r.name.toLowerCase().startsWith(q.get("room").toLowerCase()));
    if (i >= 0) $("#f-room").value = String(i);
  }

  const nights = () => Math.round((Date.parse($("#f-out").value) - Date.parse($("#f-in").value)) / DAY);

  function summary() {
    const room = ROOMS[Number($("#f-room").value)];
    const n = nights();
    const rooms = Math.max(1, Number($("#f-rooms").value) || 1);
    const adults = Number($("#f-adults").value) || 0, kids = Number($("#f-children").value) || 0;
    $("#s-room").textContent = rooms > 1 ? `${rooms} × ${room.name}` : room.name;
    $("#s-dates").textContent = n > 0 ? `${nice($("#f-in").value)} → ${nice($("#f-out").value)} · ${n} night${n > 1 ? "s" : ""}` : "Choose valid dates";
    $("#s-guests").textContent = `${adults} adult${adults === 1 ? "" : "s"}${kids ? `, ${kids} child${kids > 1 ? "ren" : ""}` : ""}`;
    $("#s-total").textContent = room.rate && n > 0 ? `$${(room.rate * n * rooms).toLocaleString()}` : "On request";
  }

  $("#f-in").addEventListener("change", () => {
    const next = iso(new Date(Date.parse($("#f-in").value) + DAY));
    $("#f-out").min = next;
    if ($("#f-out").value <= $("#f-in").value) $("#f-out").value = next;
    summary();
  });
  form.addEventListener("input", summary);
  summary();

  function reference() {
    const d = new Date();
    const pad = (x) => String(x).padStart(2, "0");
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `KR-${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${rand}`;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const err = (m, el) => { $("#req-error").textContent = m; if (el) el.focus(); };
    $("#req-error").textContent = "";

    const name = $("#f-name").value.trim();
    const wa = $("#f-wa").value.trim();
    const email = $("#f-email").value.trim();
    const n = nights();
    if (!$("#f-in").value || !$("#f-out").value || n < 1) return err("Please choose a check-out date after check-in.", $("#f-out"));
    if ((Number($("#f-adults").value) || 0) < 1) return err("Please enter at least 1 adult.", $("#f-adults"));
    if (!name) return err("Please enter your full name.", $("#f-name"));
    if (wa.replace(/\D/g, "").length < 8) return err("Please enter your WhatsApp number with country code.", $("#f-wa"));
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err("Please check your email address.", $("#f-email"));

    const room = ROOMS[Number($("#f-room").value)];
    const rooms = Math.max(1, Number($("#f-rooms").value) || 1);
    const extras = [...form.querySelectorAll('input[name="extra"]:checked')].map((c) => c.value);
    const notes = $("#f-notes").value.trim();
    const ref = reference();

    const lines = [
      "*Booking request — Kanon Hotel Khartoum*",
      `Reference: ${ref}`,
      "",
      `Name: ${name}`,
      `WhatsApp: ${wa}`,
      email ? `Email: ${email}` : null,
      $("#f-nat").value.trim() ? `Nationality: ${$("#f-nat").value.trim()}` : null,
      "",
      `Check-in: ${nice($("#f-in").value)}`,
      `Check-out: ${nice($("#f-out").value)} (${n} night${n > 1 ? "s" : ""})`,
      `Room: ${rooms > 1 ? rooms + " × " : ""}${room.name}`,
      `Guests: ${$("#f-adults").value} adult(s), ${$("#f-children").value || 0} child(ren)`,
      room.rate ? `Estimated total: $${(room.rate * n * rooms).toLocaleString()}` : null,
      extras.length ? "" : null,
      extras.length ? `Other arrangements: ${extras.join(", ")}` : null,
      notes ? `Notes: ${notes}` : null,
      "",
      "Please confirm availability. Thank you.",
    ].filter((l) => l !== null);

    const url = `https://wa.me/${HOTEL_WHATSAPP}?text=${encodeURIComponent(lines.join("\n"))}`;
    if (window.kanonSaveRequest) window.kanonSaveRequest({
      type: "room", ref, message: lines.join("\n"),
      data: { name, whatsapp: wa, email, nationality: $("#f-nat").value.trim(),
              check_in: $("#f-in").value, check_out: $("#f-out").value, room: room.name, rooms,
              adults: $("#f-adults").value, children: $("#f-children").value || "0",
              guests: `${$("#f-adults").value} adult(s), ${$("#f-children").value || 0} child(ren)`,
              extras: extras.join(", "), notes },
    });
    $("#done-ref").textContent = ref;
    $("#done-link").href = url;
    $("#req-done").hidden = false;
    window.open(url, "_blank", "noopener");
    $("#req-done").scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("#year").textContent = new Date().getFullYear();
})();
