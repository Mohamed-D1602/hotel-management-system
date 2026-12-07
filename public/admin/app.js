/* Kanon Hotel back office — single-page app (no build step). */
"use strict";

// ---------------------------------------------------------------- state
const state = {
  token: localStorage.getItem("hms_token") || null,
  user: null,
  properties: [],
  propertyId: Number(localStorage.getItem("hms_property")) || null,
  page: "dashboard",
};

const $ = (sel, root = document) => root.querySelector(sel);
const el = (html) => {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function currentProperty() {
  return state.properties.find((p) => p.id === state.propertyId);
}
function money(v) {
  const cur = currentProperty()?.currency || "";
  return `${Number(v).toLocaleString()} ${cur}`.trim();
}

// ---------------------------------------------------------------- api
async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) { signOutLocal(); throw new Error(data.error || "Signed out"); }
  if (!res.ok) throw new Error(data.error || "Something went wrong");
  return data;
}

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(message, isError = false) {
  const t = $("#toast");
  t.textContent = message;
  t.classList.toggle("error", isError);
  t.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add("hidden"), 3200);
}

// ---------------------------------------------------------------- modal
function openModal(title, bodyHTML, onSubmit, submitLabel = "Save") {
  const root = $("#modal-root");
  root.innerHTML = "";
  const backdrop = el(`
    <div class="modal-backdrop">
      <form class="modal">
        <h3>${esc(title)}</h3>
        <div class="modal-body">${bodyHTML}</div>
        <div class="modal-actions">
          <button type="button" class="btn" data-close>Cancel</button>
          <button type="submit" class="btn btn-primary">${esc(submitLabel)}</button>
        </div>
      </form>
    </div>`);
  root.appendChild(backdrop);
  const close = () => (root.innerHTML = "");
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });
  $("[data-close]", backdrop).addEventListener("click", close);
  $("form", backdrop).addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await onSubmit(new FormData(e.target), close); }
    catch (err) { toast(err.message, true); }
  });
  return backdrop;
}

// ---------------------------------------------------------------- auth
function signOutLocal() {
  state.token = null; state.user = null;
  localStorage.removeItem("hms_token");
  showLogin();
}

function showLogin() {
  $("#app-view").classList.add("hidden");
  $("#login-view").classList.remove("hidden");
}

async function boot() {
  if (!state.token) return showLogin();
  try {
    const { user } = await api("/api/auth/me");
    state.user = user;
    await enterApp();
  } catch { showLogin(); }
}

async function enterApp() {
  $("#login-view").classList.add("hidden");
  $("#app-view").classList.remove("hidden");
  $("#user-name").textContent = state.user.name;
  $("#user-role").textContent = String(state.user.role || "").replace("_", " ");
  $("#user-avatar").textContent = initials(state.user.name);
  state.properties = await api("/api/properties");
  if (!state.propertyId || !currentProperty()) {
    state.propertyId = state.properties[0]?.id || null;
  }
  renderPropertySwitcher();
  navigate(state.page);
  const dep = location.hash.match(/^#deposit=(\d+):(.*)$/);
  if (dep) {
    history.replaceState(null, "", "/admin/");
    paymentsModal({ id: Number(dep[1]), code: decodeURIComponent(dep[2]) }).catch((e) => toast(e.message, true));
  }
}

function renderPropertySwitcher() {
  const sel = $("#property-switcher");
  sel.innerHTML = state.properties
    .map((p) => `<option value="${p.id}" ${p.id === state.propertyId ? "selected" : ""}>${esc(p.name)}</option>`)
    .join("");
}

// ---------------------------------------------------------------- routing
function navigate(page) {
  state.page = page;
  document.querySelectorAll(".nav-item").forEach((b) =>
    b.classList.toggle("active", b.dataset.page === page));
  document.querySelectorAll(".page").forEach((p) => p.classList.add("hidden"));
  $(`#page-${page}`).classList.remove("hidden");
  const renderers = {
    dashboard: renderDashboard,
    board: renderBoard,
    reservations: renderReservations,
    requests: renderRequests,
    rooms: renderRooms,
    guests: renderGuests,
    housekeeping: renderHousekeeping,
    accounts: renderAccounts,
    activity: renderActivity,
    "room-types": renderRoomTypes,
    properties: renderProperties,
    settings: renderSettings,
  };
  renderers[page]?.().catch((e) => toast(e.message, true));
  updateRequestBadge();
}

// ---------------------------------------------------------------- shared helpers
function refreshPage() { navigate(state.page); }
const initials = (name) => String(name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const typeAbbr = (name) => String(name || "").split(/\s+/).map((w) => w[0]).join("").toUpperCase().slice(0, 3);
function niceDate(iso) {
  const d = new Date(iso + "T12:00:00");
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}
function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

// ---------------------------------------------------------------- today (dashboard)
async function renderDashboard() {
  const root = $("#page-dashboard");
  const p = currentProperty();
  if (!p) { root.innerHTML = `<p class="empty">Add a property to get started.</p>`; return; }
  const [d, reqs] = await Promise.all([
    api(`/api/properties/${p.id}/dashboard`),
    api(`/api/properties/${p.id}/requests?status=new`).catch(() => []),
  ]);
  const tab = root.dataset.tab || "arrivals";
  const firstName = (state.user?.name || "").split(" ")[0];
  const arrivedCount = d.arrivals.filter((a) => a.status === "checked_in").length;
  const departedCount = d.departures.filter((a) => a.status === "checked_out").length;
  const hk = d.housekeeping || { dirty: d.housekeeping_dirty, ready: 0, out_of_service: 0 };
  const allRooms = d.rooms.total + (hk.out_of_service || 0);
  const pct = (n) => allRooms ? (n / allRooms) * 100 : 0;
  const lists = { arrivals: d.arrivals, departures: d.departures, inhouse: d.in_house || [] };
  const list = lists[tab];

  const actionFor = (r) => {
    if (tab === "arrivals" && r.status === "booked")
      return `<button class="btn btn-small btn-primary" data-act="check-in" data-id="${r.id}">Check in</button>`;
    if (r.status === "checked_in" && (tab === "departures" || r.check_out <= d.date))
      return `<button class="btn btn-small btn-gold" data-act="check-out" data-id="${r.id}">Check out</button>`;
    if (r.status === "checked_in")
      return `<button class="btn btn-small" data-act="payments" data-id="${r.id}">Folio</button>`;
    return `<button class="btn btn-small" data-act="invoice" data-id="${r.id}">Invoice</button>`;
  };
  const statusPill = (r) => {
    if (tab === "arrivals") return r.status === "checked_in"
      ? `<span class="badge badge-checked_in">Arrived</span>` : `<span class="badge badge-booked">Expected</span>`;
    if (tab === "departures") return r.status === "checked_out"
      ? `<span class="badge badge-checked_out">Left</span>` : `<span class="badge badge-occupied">Due out</span>`;
    return r.balance > 0 ? `<span class="badge badge-dirty">Owes ${money(r.balance)}</span>` : `<span class="badge badge-checked_in">Settled</span>`;
  };
  const guests = (r) => `${r.adults || 1} adult${(r.adults || 1) > 1 ? "s" : ""}${r.children ? ` · ${r.children} child${r.children > 1 ? "ren" : ""}` : ""}`;

  root.innerHTML = `
    <div class="today-head">
      <div>
        <div class="eyebrow">${esc(niceDate(d.date))} · Hotel day</div>
        <h2>${greeting()}${firstName ? `, <em>${esc(firstName)}</em>` : ""}</h2>
      </div>
      <div class="today-tools">
        <div class="search-pill">
          <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="today-search" type="search" placeholder="Guest, room or booking code" autocomplete="off" aria-label="Search">
          <div id="today-results" class="search-results hidden"></div>
        </div>
        <button class="btn btn-primary" id="dash-new-res">+ New reservation</button>
      </div>
    </div>

    <div class="kpis">
      <div class="stat-card hero">
        <div class="stat-label">Occupancy tonight</div>
        <div class="stat-value">${d.occupancy_pct}<small style="color:rgba(255,255,255,.6)">%</small></div>
        <div class="meter"><span style="width:${d.occupancy_pct}%"></span></div>
        <div class="stat-note">${d.rooms.occupied} of ${d.rooms.total} rooms${d.adr ? ` · avg rate ${money(d.adr)}` : ""}</div>
      </div>
      <div class="stat-card"><div class="stat-label">Arrivals</div>
        <div class="stat-value">${d.arrivals.length}</div><div class="stat-note">${arrivedCount} checked in · ${d.arrivals.length - arrivedCount} expected</div></div>
      <div class="stat-card"><div class="stat-label">Departures</div>
        <div class="stat-value">${d.departures.length}</div><div class="stat-note">${departedCount} left · ${d.departures.length - departedCount} due out</div></div>
      <div class="stat-card"><div class="stat-label">To clean</div>
        <div class="stat-value">${hk.dirty}</div><div class="stat-note">${hk.ready || 0} rooms ready to sell</div></div>
      <div class="stat-card accent"><div class="stat-label">Collected today</div>
        <div class="stat-value" style="font-size:30px">${money(d.money?.collected_today || 0)}</div>
        <div class="stat-note">Still to collect: <span class="${d.money?.to_collect ? "owed" : ""}">${money(d.money?.to_collect || 0)}</span></div></div>
    </div>

    <div class="today-cols">
      <div class="panel">
        <div class="panel-head">
          <h3>${tab === "arrivals" ? "Arriving today" : tab === "departures" ? "Leaving today" : "In house"}</h3>
          <div class="tabs" role="tablist">
            ${[["arrivals", "Arrivals"], ["departures", "Departures"], ["inhouse", "In house"]].map(([k, l]) =>
              `<button role="tab" data-tab="${k}" class="${k === tab ? "on" : ""}">${l}<span>${lists[k].length}</span></button>`).join("")}
          </div>
        </div>
        <div class="guest-list">
          ${list.length ? list.map((r) => `
            <div class="guest-row">
              <div class="initials">${esc(initials(r.guest_name))}</div>
              <div style="min-width:0"><div class="g-name">${esc(r.guest_name)}</div>
                <div class="g-meta">${esc(r.code)} · ${guests(r)} · ${esc(r.check_in.slice(5))} → ${esc(r.check_out.slice(5))}</div></div>
              <div class="g-room">${r.room_number ? `<strong>${esc(r.room_number)}</strong>` : `<span class="g-meta">No room yet · </span>`}<span class="g-meta">${esc(r.room_type_name)}</span></div>
              ${statusPill(r)}
              <div class="row-actions">${actionFor(r)}</div>
            </div>`).join("")
          : `<p class="empty">${tab === "arrivals" ? "No arrivals today." : tab === "departures" ? "No departures today." : "No guests in house."}</p>`}
        </div>
      </div>

      <div>
        <div class="panel">
          <div class="panel-head"><h3>New requests</h3>
            <button class="btn btn-small" id="dash-all-req">All requests</button></div>
          <div class="req-mini">
            ${reqs.length ? reqs.slice(0, 3).map((r) => `
              <button class="req-item" data-go="requests">
                <span class="tag">${esc((REQ_TYPES[r.type] || r.type).toUpperCase())}</span>
                <div class="req-who">${esc(r.name || "Website guest")}</div>
                <div class="req-what">${esc(r.summary || "")}</div>
              </button>`).join("") + (reqs.length > 3 ? `<p class="g-meta" style="margin:0">+ ${reqs.length - 3} more waiting</p>` : "")
            : `<p class="empty">No new requests. Website and WhatsApp requests land here.</p>`}
          </div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Rooms right now</h3>
            <button class="btn btn-small" id="dash-board">Room board</button></div>
          <div class="stack-bar">
            <span style="width:${pct(d.rooms.occupied)}%;background:var(--navy)"></span>
            <span style="width:${pct(hk.dirty)}%;background:#E8A39B"></span>
            <span style="width:${pct(hk.ready)}%;background:var(--gold)"></span>
            <span style="width:${pct(hk.out_of_service)}%;background:#5B6880"></span>
          </div>
          <div class="legend">
            <div><i class="dot" style="background:var(--navy)"></i>Occupied<b>${d.rooms.occupied}</b></div>
            <div><i class="dot" style="background:#E8A39B"></i>To clean<b>${hk.dirty}</b></div>
            <div><i class="dot" style="background:var(--gold)"></i>Ready<b>${hk.ready}</b></div>
            <div><i class="dot" style="background:#5B6880"></i>Out of order<b>${hk.out_of_service}</b></div>
          </div>
        </div>
      </div>
    </div>`;

  $("#dash-new-res").addEventListener("click", () => newReservationModal());
  $("#dash-all-req").addEventListener("click", () => navigate("requests"));
  $("#dash-board").addEventListener("click", () => navigate("board"));
  root.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => navigate(b.dataset.go)));
  root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => {
    root.dataset.tab = b.dataset.tab; renderDashboard().catch((e) => toast(e.message, true));
  }));
  root.querySelectorAll("[data-act]").forEach((btn) =>
    btn.addEventListener("click", () => reservationAction(btn.dataset.act, Number(btn.dataset.id), list)));
  wireSearch();
}

// Quick search: guests by name/phone, and reservations by code or room number.
function wireSearch() {
  const input = $("#today-search"), box = $("#today-results");
  let timer, seq = 0;
  const close = () => box.classList.add("hidden");
  input.addEventListener("input", () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 2) return close();
    timer = setTimeout(async () => {
      const my = ++seq;
      const p = currentProperty();
      const [guests, res] = await Promise.all([
        api(`/api/guests?q=${encodeURIComponent(q)}`).catch(() => []),
        api(`/api/properties/${p.id}/reservations`).catch(() => []),
      ]);
      if (my !== seq) return;
      const ql = q.toLowerCase();
      const hits = res.filter((r) => (r.code || "").toLowerCase().includes(ql) || String(r.room_number || "") === q
        || (r.guest_name || "").toLowerCase().includes(ql)).slice(0, 6);
      const guestOnly = guests.filter((g) => !hits.some((h) => h.guest_name === g.full_name)).slice(0, 4);
      box.innerHTML = hits.map((r) => `
          <button data-res="${r.id}"><b>${esc(r.guest_name)}</b> · ${esc(r.code)}
            <small>${r.room_number ? "Room " + esc(r.room_number) + " · " : ""}${esc(r.check_in)} → ${esc(r.check_out)} · ${esc(r.status.replace("_", " "))}</small></button>`).join("")
        + guestOnly.map((g) => `<button data-guest="${g.id}"><b>${esc(g.full_name)}</b><small>Guest profile${g.phone ? " · " + esc(g.phone) : ""}</small></button>`).join("")
        || `<button disabled><small>No guest, room or booking matches “${esc(q)}”.</small></button>`;
      box.classList.remove("hidden");
      box.querySelectorAll("[data-res]").forEach((b) => b.addEventListener("click", () => {
        const r = hits.find((x) => x.id === Number(b.dataset.res)); close(); paymentsModal(r);
      }));
      box.querySelectorAll("[data-guest]").forEach((b) => b.addEventListener("click", () => {
        close(); $("#page-guests").dataset.q = input.value.trim(); navigate("guests");
      }));
    }, 220);
  });
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { input.value = ""; close(); } });
  document.addEventListener("click", (e) => { if (!e.target.closest(".search-pill")) close(); });
}

// ---------------------------------------------------------------- room board
const BOARD_STATES = {
  occupied: "Occupied", arriving: "Arriving", due_out: "Due out",
  dirty: "To clean", ready: "Ready", out_of_order: "Out of order",
};
async function renderBoard() {
  const root = $("#page-board");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const [b, d] = await Promise.all([
    api(`/api/properties/${p.id}/room-board`),
    api(`/api/properties/${p.id}/dashboard`),
  ]);
  const filter = root.dataset.filter || "all";
  const count = (s) => b.rooms.filter((r) => r.state === s).length;
  const filters = [["all", "All", b.rooms.length], ["arriving", "Arriving", count("arriving")],
    ["due_out", "Due out", count("due_out")], ["dirty", "To clean", count("dirty")], ["ready", "Ready", count("ready")]];
  const floors = {};
  for (const r of b.rooms) (floors[r.floor ?? 0] = floors[r.floor ?? 0] || []).push(r);
  const floorKeys = Object.keys(floors).map(Number).sort((a, c) => c - a);
  const ordinal = (n) => n + (["th", "st", "nd", "rd"][(n % 100 - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");
  const expected = d.arrivals.filter((a) => a.status === "booked");
  const dueOut = d.departures.filter((a) => a.status === "checked_in");
  const tileText = (r) => r.guest_name ? esc(r.guest_name)
    : r.state === "dirty" ? "Needs cleaning" : r.state === "out_of_order" ? "Out of order" : "Vacant · ready";

  root.innerHTML = `
    <div class="page-head">
      <div><div class="eyebrow">${esc(p.name)} · ${esc(niceDate(b.date))}</div><h2>Room board</h2></div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <div class="chips">${filters.map(([k, l, n]) =>
          `<button class="chip ${k === filter ? "on" : ""}" data-filter="${k}">${l}<span>${n}</span></button>`).join("")}</div>
        <button class="btn btn-gold" id="board-new">+ Walk-in / New booking</button>
      </div>
    </div>
    <div class="board-wrap">
      <div class="panel">
        ${floorKeys.length ? floorKeys.map((f) => `
          <div class="floor">
            <div class="floor-label"><b>${f ? ordinal(f) : "—"}</b>FLOOR</div>
            <div class="tiles">${floors[f].map((r) => `
              <button class="tile st-${r.state} ${filter !== "all" && r.state !== filter ? "dim" : ""}" data-room="${r.id}"
                title="Room ${esc(r.number)} · ${esc(r.room_type_name)} · ${BOARD_STATES[r.state]}">
                <span class="t-num">${esc(r.number)}<span class="t-type">${esc(typeAbbr(r.room_type_name))}</span></span>
                <span class="t-who">${tileText(r)}</span>
              </button>`).join("")}</div>
          </div>`).join("") : `<p class="empty">No rooms yet. Add rooms on the Rooms page.</p>`}
        <div class="board-legend">
          <div><i class="dot" style="background:var(--navy)"></i>Occupied</div>
          <div><i class="dot" style="background:#fff;border:2px solid var(--azure)"></i>Arriving today</div>
          <div><i class="dot" style="background:var(--warn-soft)"></i>Due out</div>
          <div><i class="dot" style="background:var(--bad-soft);border:1px solid #F2C5BF"></i>To clean</div>
          <div><i class="dot" style="background:#fff;border:1px solid var(--mist)"></i>Ready</div>
          <div><i class="dot" style="background:#5B6880"></i>Out of order</div>
        </div>
      </div>
      <div>
        <div class="mini-kpis">
          <div class="stat-card hero"><div class="stat-label">Occupancy</div><div class="stat-value">${d.occupancy_pct}%</div></div>
          <div class="stat-card"><div class="stat-label">To collect</div><div class="stat-value" style="font-size:22px">${money(d.money?.to_collect || 0)}</div></div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Arriving</h3><span class="badge badge-booked">${expected.length}</span></div>
          <div class="side-list">${expected.length ? expected.map((a) => `
            <div class="s-row"><div>${esc(a.guest_name)}<small>${a.room_number ? "Room " + esc(a.room_number) : "No room yet"} · ${esc(a.room_type_name)}</small></div>
              <button class="btn btn-small btn-primary" data-act="check-in" data-id="${a.id}">Check in</button></div>`).join("")
            : `<p class="empty">Everyone expected today has arrived.</p>`}</div>
        </div>
        <div class="panel">
          <div class="panel-head"><h3>Due out</h3><span class="badge badge-occupied">${dueOut.length}</span></div>
          <div class="side-list">${dueOut.length ? dueOut.map((a) => `
            <div class="s-row"><div>${esc(a.guest_name)}<small>Room ${esc(a.room_number || "—")}${a.balance ? ` · <span class="owed">owes ${money(a.balance)}</span>` : " · settled"}</small></div>
              <button class="btn btn-small btn-gold" data-act="check-out" data-id="${a.id}">Check out</button></div>`).join("")
            : `<p class="empty">No more departures today.</p>`}</div>
        </div>
        ${b.unassigned_arrivals.length ? `<p class="g-meta">${b.unassigned_arrivals.length} arrival(s) still need a room — use Check in to assign one.</p>` : ""}
      </div>
    </div>`;

  $("#board-new").addEventListener("click", () => newReservationModal());
  root.querySelectorAll("[data-filter]").forEach((c) => c.addEventListener("click", () => {
    root.dataset.filter = c.dataset.filter; renderBoard().catch((e) => toast(e.message, true));
  }));
  const sideList = [...expected, ...dueOut];
  root.querySelectorAll("[data-act]").forEach((btn) =>
    btn.addEventListener("click", () => reservationAction(btn.dataset.act, Number(btn.dataset.id), sideList)));
  root.querySelectorAll("[data-room]").forEach((t) => t.addEventListener("click", () =>
    roomTileAction(b.rooms.find((r) => r.id === Number(t.dataset.room)), d)));
}

// What clicking a room tile offers, depending on its state.
async function roomTileAction(room, d) {
  const resv = [...d.arrivals, ...d.departures, ...(d.in_house || [])].find((x) => x.id === room.reservation_id);
  const title = `Room ${room.number} · ${room.room_type_name}`;
  if (resv && (room.state === "occupied" || room.state === "due_out")) {
    openModal(title, `
      <p style="margin-top:0"><b>${esc(resv.guest_name)}</b> · ${esc(resv.code)}<br>
        <span class="g-meta">${esc(resv.check_in)} → ${esc(resv.check_out)} · balance <span class="${resv.balance ? "owed" : ""}">${money(resv.balance)}</span></span></p>
      <div class="row-actions">
        <button type="button" class="btn btn-small" data-x="payments">Payments</button>
        <button type="button" class="btn btn-small" data-x="edit">Edit / extend</button>
        <button type="button" class="btn btn-small" data-x="invoice">Invoice</button>
        <a class="btn btn-small" href="/admin/registration.html?id=${resv.id}" target="_blank" rel="noopener">Reg. card</a>
      </div>`,
      async (fd, close) => { await reservationAction("check-out", resv.id, [resv]); close(); }, "Check out");
    $("#modal-root").querySelectorAll("[data-x]").forEach((b) => b.addEventListener("click", () => {
      $("#modal-root").innerHTML = ""; reservationAction(b.dataset.x, resv.id, [resv]);
    }));
  } else if (resv && room.state === "arriving") {
    reservationAction("check-in", resv.id, [resv]);
  } else if (room.state === "dirty") {
    openModal(title, `<p style="margin-top:0">This room is waiting for housekeeping.</p>`,
      async (fd, close) => {
        await api(`/api/rooms/${room.id}`, { method: "PUT", body: { housekeeping: "clean" } });
        close(); toast(`Room ${room.number} marked clean`); refreshPage();
      }, "Mark clean");
  } else if (room.state === "out_of_order") {
    openModal(title, `<p style="margin-top:0">This room is out of order.</p>`,
      async (fd, close) => {
        await api(`/api/rooms/${room.id}`, { method: "PUT", body: { status: "available" } });
        close(); toast(`Room ${room.number} back in service`); refreshPage();
      }, "Back in service");
  } else {
    openModal(title, `<p style="margin-top:0">Vacant and ready to sell.</p>
      <p class="g-meta">Create a booking for tonight; check the guest in from the Today page or the Arriving list.</p>`,
      async (fd, close) => { close(); newReservationModal(); }, "New booking");
  }
}

// ---------------------------------------------------------------- reservations
async function renderReservations() {
  const root = $("#page-reservations");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const status = root.dataset.filter || "";
  const list = await api(`/api/properties/${p.id}/reservations${status ? `?status=${status}` : ""}`);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Reservations</h2><p class="page-sub">${esc(p.name)}</p></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn" href="/admin/registration.html?blank=1" target="_blank" rel="noopener">Blank reg. card</a>
        <button class="btn btn-primary" id="res-new">New reservation</button>
      </div>
    </div>
    <div class="toolbar">
      <label>Status
        <select id="res-filter">
          <option value="">All</option>
          ${["booked", "checked_in", "checked_out", "cancelled"].map((s) =>
            `<option value="${s}" ${s === status ? "selected" : ""}>${s.replace("_", " ")}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Code</th><th>Guest</th><th>Room</th><th>Dates</th><th>Total</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${list.length ? list.map((r) => `
            <tr>
              <td>${esc(r.code)}</td>
              <td>${esc(r.guest_name)}<br><small>${esc(r.guest_phone || "")}</small></td>
              <td>${esc(r.room_number || "—")}<br><small>${esc(r.room_type_name)}</small></td>
              <td>${esc(r.check_in)} → ${esc(r.check_out)}</td>
              <td>${money(r.total)}</td>
              <td><span class="badge badge-${r.status}">${esc(r.status.replace("_", " "))}</span></td>
              <td class="row-actions">
                ${r.status === "booked" ? `<button class="btn btn-small btn-primary" data-act="check-in" data-id="${r.id}">Check in</button>
                  <button class="btn btn-small btn-danger" data-act="cancel" data-id="${r.id}">Cancel</button>` : ""}
                ${r.status === "checked_in" ? `<button class="btn btn-small btn-primary" data-act="check-out" data-id="${r.id}">Check out</button>` : ""}
                ${["booked", "checked_in"].includes(r.status) ? `<button class="btn btn-small" data-act="edit" data-id="${r.id}">Edit</button>` : ""}
                ${r.status === "booked" ? `<button class="btn btn-small" data-act="no-show" data-id="${r.id}">No-show</button>` : ""}
                <button class="btn btn-small" data-act="payments" data-id="${r.id}">Payments</button>
                ${r.status !== "cancelled" ? `<a class="btn btn-small" href="/admin/registration.html?id=${r.id}" target="_blank" rel="noopener">Reg. card</a>` : ""}
                <button class="btn btn-small" data-act="invoice" data-id="${r.id}">Invoice</button>
              </td>
            </tr>`).join("")
          : `<tr><td colspan="7" class="empty">No reservations yet — create the first one.</td></tr>`}
        </tbody>
      </table>
    </div>`;

  $("#res-new").addEventListener("click", () => newReservationModal());
  $("#res-filter").addEventListener("change", (e) => {
    root.dataset.filter = e.target.value;
    renderReservations();
  });
  root.querySelectorAll("[data-act]").forEach((btn) =>
    btn.addEventListener("click", () => reservationAction(btn.dataset.act, Number(btn.dataset.id), list)));
}

async function reservationAction(act, id, list) {
  const r = list.find((x) => x.id === id);
  try {
    if (act === "check-in") {
      if (r.room_id) {
        await api(`/api/reservations/${id}/check-in`, { method: "POST", body: {} });
        return afterCheckIn(r);
      } else {
        return assignRoomAndCheckIn(r);
      }
    } else if (act === "check-out") {
      await api(`/api/reservations/${id}/check-out`, { method: "POST" });
      toast(`Checked out ${r.guest_name} — room marked for housekeeping`);
    } else if (act === "cancel") {
      await api(`/api/reservations/${id}/cancel`, { method: "POST" });
      toast("Reservation cancelled");
    } else if (act === "no-show") {
      await api(`/api/reservations/${id}/no-show`, { method: "POST" });
      toast("Marked as no-show");
    } else if (act === "edit") {
      return editReservationModal(r);
    } else if (act === "invoice") {
      return printInvoice(id);
    } else if (act === "payments") {
      return paymentsModal(r);
    }
    refreshPage();
  } catch (e) { toast(e.message, true); }
}

async function assignRoomAndCheckIn(r) {
  const p = currentProperty();
  const { rooms } = await api(
    `/api/properties/${p.id}/availability?check_in=${r.check_in}&check_out=${r.check_out}`);
  const sameType = rooms.filter((x) => x.room_type_id === r.room_type_id);
  const pool = sameType.length ? sameType : rooms;
  if (!pool.length) return toast("No rooms free for these dates", true);
  const hkLabel = { clean: "clean", inspected: "inspected ✓", dirty: "needs cleaning" };

  openModal(`Check in — ${r.guest_name}`, `
    <p style="margin-top:0" class="g-meta">${esc(r.code)} · ${esc(r.check_in)} → ${esc(r.check_out)} · ${esc(r.room_type_name || "")}</p>
    <label>Room
      <select name="room_id" required>
        ${pool.map((x) => `<option value="${x.id}" data-hk="${x.housekeeping}">Room ${esc(x.number)} — ${esc(x.room_type_name)} · ${hkLabel[x.housekeeping] || x.housekeeping}</option>`).join("")}
      </select>
    </label>
    ${sameType.length ? "" : `<p class="g-meta">No ${esc(r.room_type_name || "")} room is free, so all free rooms are listed.</p>`}
    <p id="hk-warn" class="form-error" style="min-height:0"></p>`,
    async (fd, close) => {
      const roomId = Number(fd.get("room_id"));
      await api(`/api/reservations/${r.id}/check-in`, { method: "POST", body: { room_id: roomId } });
      close(); afterCheckIn(r);
    }, "Check in");
  const sel = $('#modal-root [name="room_id"]');
  const warn = () => { $("#hk-warn").textContent = sel.selectedOptions[0]?.dataset.hk === "dirty"
    ? "This room has not been cleaned yet. Choose a clean room, or have housekeeping finish it first." : ""; };
  sel.addEventListener("change", warn); warn();
}

// After check-in the registration card opens straight away (same tab, nothing to miss);
// its "Next: take deposit" link brings staff back here with the payment form open.
function afterCheckIn(r) {
  location.href = `/admin/registration.html?id=${r.id}&checkin=1`;
}

// How a payment reads: "250,000 SDG (≈ 104.17 USD)" or "100 USD".
function paymentLabel(p, base) {
  const cur = p.currency || base;
  const given = p.amount_original ?? p.amount;
  return cur !== base
    ? `${Number(given).toLocaleString()} ${cur} <small class="g-meta">≈ ${Number(p.amount).toLocaleString()} ${base} @ ${Number(p.fx_rate).toLocaleString()}</small>`
    : `${Number(given).toLocaleString()} ${cur}`;
}
const METHOD_LABEL = { cash: "Cash", bank_transfer: "Bank transfer", card: "Card", other: "Other",
  mobile_money: "Mobile money" };

async function paymentsModal(r, justPaid = null) {
  const data = await api(`/api/reservations/${r.id}/payments`);
  const prop = data.property || {};
  const base = prop.currency || "USD";
  openModal(`Payments — ${r.code}`, `
    <p style="margin-top:0">Total ${money(data.total)} · Paid ${money(data.paid)} ·
      <strong>Balance <span class="${data.balance > 0 ? "owed" : ""}">${money(data.balance)}</span></strong>
      <span id="pay-bal-sdg" class="g-meta"></span></p>
    ${data.payments.length ? `<table style="margin-bottom:14px">
      <thead><tr><th>Date</th><th>Amount</th><th>Method</th><th>Ref.</th><th></th></tr></thead>
      <tbody>${data.payments.map((p) => `
        <tr${p.id === justPaid ? ' style="background:var(--gold-soft)"' : ""}><td>${esc(p.paid_at.slice(0, 10))}</td><td>${paymentLabel(p, base)}</td>
          <td>${esc(METHOD_LABEL[p.method] || p.method)}</td><td>${esc(p.reference || "")}</td>
          <td><button type="button" class="btn btn-small${p.id === justPaid ? " btn-gold" : ""}" data-receipt="${p.id}">Receipt</button></td></tr>`).join("")}
      </tbody></table>` : `<p class="empty">No payments recorded yet.</p>`}
    <label>Paid with</label>
    <div class="chips" id="pay-way" style="margin:-6px 0 14px">
      <button type="button" class="chip on" data-way="usd">Dollars (USD)</button>
      <button type="button" class="chip" data-way="sdg">Sudanese Pounds (SDG)</button>
      <button type="button" class="chip" data-way="bank">Bank transfer</button>
    </div>
    <input type="hidden" name="method" value="cash"><input type="hidden" name="currency" value="USD">
    <div id="pay-bank" class="req-msg hidden" style="margin:0 0 14px">Transfer to: <b>${esc(prop.bank_account_name || "—")}</b> · Account no. <b>${esc(prop.bank_account_number || "—")}</b>
      <div class="chips" style="margin-top:8px">
        <button type="button" class="chip on" data-bcur="USD">in USD</button>
        <button type="button" class="chip" data-bcur="SDG">in SDG</button>
      </div></div>
    <div class="grid-2">
      <label>Amount <span id="pay-cur">(USD)</span><input type="number" name="amount" min="0" step="0.01" required
        value="${data.balance > 0 ? data.balance : ""}"></label>
      <label id="pay-rate-wrap" class="hidden">Exchange rate (SDG per 1 ${esc(base)})
        <input type="number" name="fx_rate" min="0" step="0.01" value="${prop.fx_rate_sdg || ""}" placeholder="today's rate"></label>
    </div>
    <p id="pay-equiv" class="g-meta" style="margin:-4px 0 10px"></p>
    <label><span id="pay-ref-label">Receipt no.</span><input name="reference" placeholder="Receipt number"></label>`,
    async (fd, close) => {
      if (fd.get("method") === "bank_transfer" && !String(fd.get("reference") || "").trim())
        throw new Error("Enter the bank transfer reference");
      const out = await api(`/api/reservations/${r.id}/payments`, {
        method: "POST",
        body: { amount: Number(fd.get("amount")), method: fd.get("method"), currency: fd.get("currency"),
                fx_rate: Number(fd.get("fx_rate")) || null, reference: fd.get("reference") },
      });
      close(); refreshPage();
      toast("Payment recorded — print the receipt for the guest");
      paymentsModal(r, out.id);
    }, "Record payment");

  const m = $("#modal-root");
  m.querySelectorAll("[data-receipt]").forEach((b) => b.addEventListener("click", () =>
    printReceipt(r.id, Number(b.dataset.receipt)).catch((e) => toast(e.message, true))));
  if (justPaid) {
    const head = el(`<div class="req-msg" style="margin:0 0 12px;display:flex;justify-content:space-between;align-items:center;gap:10px">
      <span>✓ Payment recorded.</span>
      <span style="display:flex;gap:8px"><button type="button" class="btn btn-small btn-gold" id="pr-now">Print receipt</button>
      <button type="button" class="btn btn-small" id="pr-inv">Invoice</button></span></div>`);
    $(".modal h3", m).after(head);
    $("#pr-now").addEventListener("click", () => printReceipt(r.id, justPaid).catch((e) => toast(e.message, true)));
    $("#pr-inv").addEventListener("click", () => printInvoice(r.id).catch((e) => toast(e.message, true)));
  }
  const f = (n) => $(`[name="${n}"]`, m);
  const setCur = (cur) => {
    f("currency").value = cur;
    $("#pay-cur").textContent = `(${cur})`;
    $("#pay-rate-wrap").classList.toggle("hidden", cur === base);
    f("fx_rate").required = cur !== base;
    const amt = f("amount");
    if (data.balance > 0) amt.value = cur === base ? data.balance
      : (Number(f("fx_rate").value) ? Math.round(data.balance * Number(f("fx_rate").value)) : "");
    equiv();
  };
  const equiv = () => {
    const cur = f("currency").value, rate = Number(f("fx_rate").value), amt = Number(f("amount").value);
    $("#pay-equiv").textContent = cur !== base && rate && amt ? `= ${(Math.round(amt / rate * 100) / 100).toLocaleString()} ${base} at ${rate.toLocaleString()} SDG per ${base}` : "";
    $("#pay-bal-sdg").textContent = rate && data.balance > 0 && cur !== base ? ` ≈ ${Math.round(data.balance * rate).toLocaleString()} SDG` : "";
  };
  m.querySelectorAll("[data-way]").forEach((b) => b.addEventListener("click", () => {
    m.querySelectorAll("[data-way]").forEach((x) => x.classList.toggle("on", x === b));
    const way = b.dataset.way;
    f("method").value = way === "bank" ? "bank_transfer" : "cash";
    $("#pay-bank").classList.toggle("hidden", way !== "bank");
    $("#pay-ref-label").textContent = way === "bank" ? "Bank transfer reference" : "Receipt no.";
    f("reference").placeholder = way === "bank" ? "Reference on the transfer slip" : "Receipt number";
    const bcur = m.querySelector("[data-bcur].on")?.dataset.bcur || "USD";
    setCur(way === "sdg" ? "SDG" : way === "bank" ? bcur : "USD");
  }));
  m.querySelectorAll("[data-bcur]").forEach((b) => b.addEventListener("click", () => {
    m.querySelectorAll("[data-bcur]").forEach((x) => x.classList.toggle("on", x === b));
    setCur(b.dataset.bcur);
  }));
  f("fx_rate").addEventListener("input", () => {
    if (data.balance > 0 && Number(f("fx_rate").value)) f("amount").value = Math.round(data.balance * Number(f("fx_rate").value));
    equiv();
  });
  f("amount").addEventListener("input", equiv);
}

async function newReservationModal() {
  const p = currentProperty();
  const [types, guests] = await Promise.all([
    api(`/api/properties/${p.id}/room-types`),
    api(`/api/guests`),
  ]);
  if (!types.length) return toast("Add room types for this property first", true);

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);

  openModal("New reservation", `
    <label>Guest
      <select name="guest_id" required>
        <option value="">Select a guest…</option>
        ${guests.map((g) => `<option value="${g.id}">${esc(g.full_name)}${g.phone ? " · " + esc(g.phone) : ""}</option>`).join("")}
        <option value="__new__">＋ New guest</option>
      </select>
    </label>
    <div id="new-guest-fields" class="hidden">
      <div class="grid-2">
        <label>Full name<input name="new_guest_name"></label>
        <label>Phone<input name="new_guest_phone"></label>
      </div>
    </div>
    <div class="grid-2">
      <label>Check-in<input type="date" name="check_in" value="${today}" required></label>
      <label>Check-out<input type="date" name="check_out" value="${tomorrow}" required></label>
    </div>
    <div class="grid-2">
      <label>Room type
        <select name="room_type_id" required>
          ${types.map((t) => `<option value="${t.id}" data-rate="${t.base_rate}">${esc(t.name)} — ${t.base_rate ? money(t.base_rate) + "/night" : "rate not set"}</option>`).join("")}
        </select>
      </label>
      <label>Nightly rate<input type="number" name="nightly_rate" min="0" step="0.01" value="${types[0].base_rate}"></label>
    </div>
    <div class="grid-2">
      <label>Adults<input type="number" name="adults" min="1" value="1"></label>
      <label>Children<input type="number" name="children" min="0" value="0"></label>
    </div>
    <label>Notes<textarea name="notes" rows="2"></textarea></label>`,
    async (fd, close) => {
      let guestId = fd.get("guest_id");
      if (guestId === "__new__") {
        const name = (fd.get("new_guest_name") || "").trim();
        if (!name) throw new Error("Enter the new guest's name");
        const created = await api("/api/guests", {
          method: "POST", body: { full_name: name, phone: fd.get("new_guest_phone") } });
        guestId = created.id;
      }
      if (!guestId) throw new Error("Select a guest");
      const out = await api(`/api/properties/${p.id}/reservations`, {
        method: "POST",
        body: {
          guest_id: Number(guestId),
          room_type_id: Number(fd.get("room_type_id")),
          check_in: fd.get("check_in"),
          check_out: fd.get("check_out"),
          adults: Number(fd.get("adults")),
          children: Number(fd.get("children")),
          nightly_rate: Number(fd.get("nightly_rate")),
          notes: fd.get("notes"),
        },
      });
      close();
      toast(`Reservation created — ${out.nights} night(s), total ${money(out.total)}`);
      refreshPage();
    }, "Create reservation");

  // toggle new-guest fields; sync rate with room type
  const modal = $("#modal-root");
  $('[name="guest_id"]', modal).addEventListener("change", (e) => {
    $("#new-guest-fields", modal).classList.toggle("hidden", e.target.value !== "__new__");
  });
  $('[name="room_type_id"]', modal).addEventListener("change", (e) => {
    const rate = e.target.selectedOptions[0]?.dataset.rate || 0;
    $('[name="nightly_rate"]', modal).value = rate;
  });
}

// ---------------------------------------------------------------- rooms
async function renderRooms() {
  const root = $("#page-rooms");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const [rooms, types] = await Promise.all([
    api(`/api/properties/${p.id}/rooms`),
    api(`/api/properties/${p.id}/room-types`),
  ]);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Rooms</h2><p class="page-sub">${esc(p.name)} · ${rooms.length} rooms</p></div>
      <button class="btn btn-primary" id="room-new">Add room</button>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Room</th><th>Floor</th><th>Type</th><th>Status</th><th>Housekeeping</th><th></th></tr></thead>
        <tbody>
          ${rooms.length ? rooms.map((r) => `
            <tr>
              <td><strong>${esc(r.number)}</strong></td>
              <td>${r.floor ?? "—"}</td>
              <td>${esc(r.room_type_name)}</td>
              <td><span class="badge badge-${r.status}">${esc(r.status.replace(/_/g, " "))}</span></td>
              <td><span class="badge badge-${r.housekeeping}">${esc(r.housekeeping)}</span></td>
              <td class="row-actions">
                ${r.housekeeping !== "clean" ? `<button class="btn btn-small" data-clean="${r.id}">Mark clean</button>` : ""}
                <button class="btn btn-small" data-edit="${r.id}">Edit</button>
              </td>
            </tr>`).join("")
          : `<tr><td colspan="6" class="empty">No rooms yet — add the first one.</td></tr>`}
        </tbody>
      </table>
    </div>`;

  const roomForm = (r = {}) => `
    <div class="grid-2">
      <label>Room number<input name="number" value="${esc(r.number || "")}" required></label>
      <label>Floor<input type="number" name="floor" value="${r.floor ?? ""}"></label>
    </div>
    <label>Room type
      <select name="room_type_id" required>
        ${types.map((t) => `<option value="${t.id}" ${t.id === r.room_type_id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}
      </select>
    </label>
    ${r.id ? `
    <div class="grid-2">
      <label>Status
        <select name="status">
          ${["available", "occupied", "out_of_service"].map((s) =>
            `<option value="${s}" ${s === r.status ? "selected" : ""}>${s.replace(/_/g, " ")}</option>`).join("")}
        </select>
      </label>
      <label>Housekeeping
        <select name="housekeeping">
          ${["clean", "dirty", "inspected"].map((s) =>
            `<option value="${s}" ${s === r.housekeeping ? "selected" : ""}>${s}</option>`).join("")}
        </select>
      </label>
    </div>` : ""}`;

  $("#room-new").addEventListener("click", () => {
    if (!types.length) return toast("Add a room type first", true);
    openModal("Add room", roomForm(), async (fd, close) => {
      await api(`/api/properties/${p.id}/rooms`, {
        method: "POST",
        body: { number: fd.get("number"), floor: fd.get("floor") ? Number(fd.get("floor")) : null,
                room_type_id: Number(fd.get("room_type_id")) },
      });
      close(); toast("Room added"); renderRooms();
    }, "Add room");
  });

  root.querySelectorAll("[data-clean]").forEach((b) =>
    b.addEventListener("click", async () => {
      await api(`/api/rooms/${b.dataset.clean}`, { method: "PUT", body: { housekeeping: "clean" } });
      toast("Room marked clean"); renderRooms();
    }));

  root.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const r = rooms.find((x) => x.id === Number(b.dataset.edit));
      openModal(`Edit room ${r.number}`, roomForm(r), async (fd, close) => {
        await api(`/api/rooms/${r.id}`, {
          method: "PUT",
          body: { number: fd.get("number"), floor: fd.get("floor") ? Number(fd.get("floor")) : null,
                  room_type_id: Number(fd.get("room_type_id")),
                  status: fd.get("status"), housekeeping: fd.get("housekeeping") },
        });
        close(); toast("Room updated"); renderRooms();
      });
    }));
}

// ---------------------------------------------------------------- guests
async function renderGuests() {
  const root = $("#page-guests");
  const q = root.dataset.q || "";
  const guests = await api(`/api/guests${q ? `?q=${encodeURIComponent(q)}` : ""}`);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Guests</h2><p class="page-sub">Shared across all properties</p></div>
      <button class="btn btn-primary" id="guest-new">Add guest</button>
    </div>
    <div class="toolbar">
      <label style="min-width:260px">Search
        <input id="guest-search" placeholder="Name, email or phone" value="${esc(q)}">
      </label>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>Nationality</th><th></th></tr></thead>
        <tbody>
          ${guests.length ? guests.map((g) => `
            <tr>
              <td><strong>${esc(g.full_name)}</strong></td>
              <td>${esc(g.phone || "—")}</td>
              <td>${esc(g.email || "—")}</td>
              <td>${esc(g.nationality || "—")}</td>
              <td class="row-actions"><button class="btn btn-small" data-edit="${g.id}">Edit</button></td>
            </tr>`).join("")
          : `<tr><td colspan="5" class="empty">No guests found.</td></tr>`}
        </tbody>
      </table>
    </div>`;

  const guestForm = (g = {}) => `
    <label>Full name<input name="full_name" value="${esc(g.full_name || "")}" required></label>
    <div class="grid-2">
      <label>Phone<input name="phone" value="${esc(g.phone || "")}"></label>
      <label>Email<input type="email" name="email" value="${esc(g.email || "")}"></label>
    </div>
    <div class="grid-2">
      <label>Nationality<input name="nationality" value="${esc(g.nationality || "")}"></label>
      <label>ID / passport<input name="id_document" value="${esc(g.id_document || "")}"></label>
    </div>
    <label>Notes<textarea name="notes" rows="2">${esc(g.notes || "")}</textarea></label>`;

  let searchTimer;
  $("#guest-search").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { root.dataset.q = e.target.value; renderGuests(); }, 350);
  });

  $("#guest-new").addEventListener("click", () =>
    openModal("Add guest", guestForm(), async (fd, close) => {
      await api("/api/guests", { method: "POST", body: Object.fromEntries(fd) });
      close(); toast("Guest added"); renderGuests();
    }, "Add guest"));

  root.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const g = guests.find((x) => x.id === Number(b.dataset.edit));
      openModal(`Edit — ${g.full_name}`, guestForm(g), async (fd, close) => {
        await api(`/api/guests/${g.id}`, { method: "PUT", body: Object.fromEntries(fd) });
        close(); toast("Guest updated"); renderGuests();
      });
    }));
}

// ---------------------------------------------------------------- room types
async function renderRoomTypes() {
  const root = $("#page-room-types");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const types = await api(`/api/properties/${p.id}/room-types`);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Room types &amp; rates</h2><p class="page-sub">${esc(p.name)} · rates in ${esc(p.currency)}</p></div>
      <button class="btn btn-primary" id="type-new">Add room type</button>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Type</th><th>Description</th><th>Capacity</th><th>Nightly rate</th><th></th></tr></thead>
        <tbody>
          ${types.length ? types.map((t) => `
            <tr>
              <td><strong>${esc(t.name)}</strong></td>
              <td>${esc(t.description || "—")}</td>
              <td>${t.capacity}</td>
              <td>${t.base_rate ? money(t.base_rate) : '<span class="empty">not set</span>'}</td>
              <td class="row-actions"><button class="btn btn-small" data-edit="${t.id}">Edit</button></td>
            </tr>`).join("")
          : `<tr><td colspan="5" class="empty">No room types yet.</td></tr>`}
        </tbody>
      </table>
    </div>`;

  const typeForm = (t = {}) => `
    <label>Name<input name="name" value="${esc(t.name || "")}" required></label>
    <label>Description<input name="description" value="${esc(t.description || "")}"></label>
    <div class="grid-2">
      <label>Capacity<input type="number" name="capacity" min="1" value="${t.capacity ?? 2}"></label>
      <label>Nightly rate (${esc(p.currency)})<input type="number" name="base_rate" min="0" step="0.01" value="${t.base_rate ?? 0}"></label>
    </div>`;

  $("#type-new").addEventListener("click", () =>
    openModal("Add room type", typeForm(), async (fd, close) => {
      await api(`/api/properties/${p.id}/room-types`, {
        method: "POST",
        body: { name: fd.get("name"), description: fd.get("description"),
                capacity: Number(fd.get("capacity")), base_rate: Number(fd.get("base_rate")) },
      });
      close(); toast("Room type added"); renderRoomTypes();
    }, "Add room type"));

  root.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const t = types.find((x) => x.id === Number(b.dataset.edit));
      openModal(`Edit — ${t.name}`, typeForm(t), async (fd, close) => {
        await api(`/api/room-types/${t.id}`, {
          method: "PUT",
          body: { name: fd.get("name"), description: fd.get("description"),
                  capacity: Number(fd.get("capacity")), base_rate: Number(fd.get("base_rate")) },
        });
        close(); toast("Room type updated"); renderRoomTypes();
      });
    }));
}

// ---------------------------------------------------------------- properties
async function renderProperties() {
  const root = $("#page-properties");
  const [properties, brands] = await Promise.all([
    api("/api/properties"), api("/api/brands"),
  ]);
  const isAdmin = state.user.role === "admin";

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Properties</h2><p class="page-sub">All brands and locations</p></div>
      ${isAdmin ? `<div class="row-actions">
        <button class="btn" id="brand-new">Add brand</button>
        <button class="btn btn-primary" id="prop-new">Add property</button>
      </div>` : ""}
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Property</th><th>Brand</th><th>Location</th><th>Currency</th>${isAdmin ? "<th></th>" : ""}</tr></thead>
        <tbody>
          ${properties.map((p) => `
            <tr>
              <td><strong>${esc(p.name)}</strong><br><small>${esc(p.address || "")}</small></td>
              <td>${esc(p.brand_name)}</td>
              <td>${esc(p.city)}, ${esc(p.country)}</td>
              <td>${esc(p.currency)}</td>
              ${isAdmin ? `<td class="row-actions"><button class="btn btn-small" data-edit="${p.id}">Edit</button></td>` : ""}
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;

  if (!isAdmin) return;

  const propForm = (p = {}) => `
    ${!p.id ? `<label>Brand
      <select name="brand_id" required>
        ${brands.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join("")}
      </select>
    </label>` : ""}
    <label>Property name<input name="name" value="${esc(p.name || "")}" required></label>
    <div class="grid-2">
      <label>City<input name="city" value="${esc(p.city || "")}" required></label>
      <label>Country<input name="country" value="${esc(p.country || "")}" required></label>
    </div>
    <label>Address<input name="address" value="${esc(p.address || "")}"></label>
    <div class="grid-2">
      <label>Phone<input name="phone" value="${esc(p.phone || "")}"></label>
      <label>Currency<input name="currency" value="${esc(p.currency || "USD")}" maxlength="3"></label>
    </div>
    <label>Timezone<input name="timezone" value="${esc(p.timezone || "UTC")}"></label>
    <div class="grid-2">
      <label>Bank account name<input name="bank_account_name" value="${esc(p.bank_account_name || "")}"></label>
      <label>Bank account number<input name="bank_account_number" value="${esc(p.bank_account_number || "")}"></label>
    </div>
    <label>Exchange rate (SDG per 1 ${esc(p.currency || "USD")})<input type="number" step="0.01" min="0" name="fx_rate_sdg" value="${p.fx_rate_sdg || ""}"
      placeholder="Updated each time a payment in SDG is taken"></label>`;

  $("#brand-new").addEventListener("click", () =>
    openModal("Add brand", `<label>Brand name<input name="name" required placeholder="e.g. Kanon Hotels"></label>`,
      async (fd, close) => {
        await api("/api/brands", { method: "POST", body: { name: fd.get("name") } });
        close(); toast("Brand added"); renderProperties();
      }, "Add brand"));

  $("#prop-new").addEventListener("click", () =>
    openModal("Add property", propForm(), async (fd, close) => {
      await api("/api/properties", {
        method: "POST",
        body: { ...Object.fromEntries(fd), brand_id: Number(fd.get("brand_id")) },
      });
      close(); toast("Property added");
      state.properties = await api("/api/properties");
      renderPropertySwitcher(); renderProperties();
    }, "Add property"));

  root.querySelectorAll("[data-edit]").forEach((b) =>
    b.addEventListener("click", () => {
      const p = properties.find((x) => x.id === Number(b.dataset.edit));
      openModal(`Edit — ${p.name}`, propForm(p), async (fd, close) => {
        await api(`/api/properties/${p.id}`, { method: "PUT", body: Object.fromEntries(fd) });
        close(); toast("Property updated");
        state.properties = await api("/api/properties");
        renderPropertySwitcher(); renderProperties();
      });
    }));
}

// ---------------------------------------------------------------- wiring
$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("#login-error").textContent = "";
  try {
    const data = await api("/api/auth/login", {
      method: "POST",
      body: { email: $("#login-email").value, password: $("#login-password").value },
    });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem("hms_token", data.token);
    await enterApp();
  } catch (err) {
    $("#login-error").textContent = err.message;
  }
});

$("#logout-btn").addEventListener("click", async () => {
  try { await api("/api/auth/logout", { method: "POST" }); } catch {}
  signOutLocal();
});

document.querySelectorAll(".nav-item").forEach((b) =>
  b.addEventListener("click", () => navigate(b.dataset.page)));
$("#audit-open").addEventListener("click", () => navigate("accounts"));

$("#property-switcher").addEventListener("change", (e) => {
  state.propertyId = Number(e.target.value);
  localStorage.setItem("hms_property", state.propertyId);
  navigate(state.page);
});

// ---------------------------------------------------------------- website requests inbox
const REQ_TYPES = { room: "Room", delegation: "Delegation", conference: "Hall", dining: "Table", other: "Other" };

async function updateRequestBadge() {
  const p = currentProperty();
  if (!p || !state.token) return;
  try {
    const { n } = await api(`/api/properties/${p.id}/requests/count`);
    const b = $("#req-badge");
    b.textContent = n; b.classList.toggle("hidden", !n);
  } catch {}
}
setInterval(updateRequestBadge, 60000);

function waLink(num) {
  const d = String(num || "").replace(/\D/g, "");
  return d ? `<a href="https://wa.me/${d}" target="_blank" rel="noopener">${esc(num)}</a>` : "";
}

async function renderRequests() {
  const root = $("#page-requests");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const status = root.dataset.filter ?? "new";
  const list = await api(`/api/properties/${p.id}/requests${status ? `?status=${status}` : ""}`);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Website requests</h2>
        <p class="page-sub">Room, delegation, hall and table requests from the website. Requests sent by WhatsApp
          from the public website: use <b>Paste from WhatsApp</b>.</p></div>
      <button class="btn btn-primary" id="req-paste">Paste from WhatsApp</button>
    </div>
    <div class="toolbar">
      <label>Show
        <select id="req-filter">
          ${[["new", "New"], ["handled", "Handled"], ["dismissed", "Dismissed"], ["", "All"]].map(([v, l]) =>
            `<option value="${v}" ${v === status ? "selected" : ""}>${l}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="panel">
      <table>
        <thead><tr><th>Received</th><th>Type</th><th>Guest</th><th>Request</th><th>Status</th><th></th></tr></thead>
        <tbody>
          ${list.length ? list.map((r) => `
            <tr>
              <td>${esc((r.created_at || "").slice(0, 16))}<br><small>${r.source === "whatsapp" ? "Pasted from WhatsApp" : "Website"}</small></td>
              <td><span class="badge badge-booked">${REQ_TYPES[r.type] || r.type}</span><br><small>${esc(r.ref || "")}</small></td>
              <td>${esc(r.name || "—")}<br><small>${waLink(r.whatsapp)}${r.email ? "<br>" + esc(r.email) : ""}</small></td>
              <td>${esc(r.summary || "")}${r.data.extras ? `<br><small>${esc(r.data.extras)}</small>` : ""}${r.data.notes ? `<br><small>“${esc(r.data.notes)}”</small>` : ""}</td>
              <td><span class="badge badge-${r.status === "new" ? "booked" : r.status === "handled" ? "checked_in" : "cancelled"}">${r.status}</span>
                ${r.reservation_id ? "<br><small>Reservation created</small>" : ""}</td>
              <td class="row-actions">
                ${r.type === "room" && !r.reservation_id && r.status !== "dismissed" ? `<button class="btn btn-small btn-primary" data-req="convert" data-id="${r.id}">Create reservation</button>` : ""}
                <button class="btn btn-small" data-req="view" data-id="${r.id}">View</button>
                ${r.status === "new" ? `<button class="btn btn-small" data-req="handled" data-id="${r.id}">Mark handled</button>
                  <button class="btn btn-small btn-danger" data-req="dismissed" data-id="${r.id}">Dismiss</button>`
                  : `<button class="btn btn-small" data-req="new" data-id="${r.id}">Reopen</button>`}
              </td>
            </tr>`).join("")
          : `<tr><td colspan="6" class="empty">${status === "new" ? "No new requests." : "Nothing here."}</td></tr>`}
        </tbody>
      </table>
    </div>`;

  $("#req-filter").addEventListener("change", (e) => { root.dataset.filter = e.target.value; renderRequests(); });
  $("#req-paste").addEventListener("click", () => openModal("Paste a request from WhatsApp", `
      <p style="margin:0 0 8px">In WhatsApp, press and hold the guest's request message → <b>Copy</b>, then paste it here.</p>
      <label>Request message<textarea name="text" rows="12" required placeholder="*Booking request — Kanon Hotel Khartoum*&#10;Reference: KR-…"></textarea></label>`,
    async (fd, close) => {
      const out = await api("/api/requests/import", { method: "POST", body: { text: fd.get("text"), property_id: p.id } });
      close(); toast(`${REQ_TYPES[out.type] || "Request"} request added`);
      root.dataset.filter = "new"; renderRequests(); updateRequestBadge();
    }, "Add to inbox"));

  root.querySelectorAll("[data-req]").forEach((btn) => btn.addEventListener("click", async () => {
    const r = list.find((x) => x.id === Number(btn.dataset.id));
    const act = btn.dataset.req;
    try {
      if (act === "view") {
        return openModal(`Request ${r.ref || ""}`, `<pre class="req-msg">${esc(r.message || "")}</pre>`, async (fd, close) => close(), "Close");
      }
      if (act === "convert") return convertRequestModal(r);
      await api(`/api/requests/${r.id}/status`, { method: "POST", body: { status: act } });
      toast(act === "new" ? "Request reopened" : `Request ${act}`);
      renderRequests(); updateRequestBadge();
    } catch (e) { toast(e.message, true); }
  }));
}

async function convertRequestModal(r) {
  const p = currentProperty();
  const types = await api(`/api/properties/${p.id}/room-types`);
  const d = r.data || {};
  const guess = types.find((t) => (d.room || "").toLowerCase().startsWith(t.name.toLowerCase().split(" (")[0]))
    || types[0];
  openModal(`Create reservation — ${r.name || "guest"}`, `
    <p style="margin:0 0 6px"><b>${esc(r.summary || "")}</b></p>
    ${d.extras || d.notes ? `<p class="req-msg" style="margin:0 0 14px">${d.extras ? "Arrangements: " + esc(d.extras) : ""}${d.extras && d.notes ? "\n" : ""}${d.notes ? "Notes: " + esc(d.notes) : ""}</p>` : ""}
    <div class="grid-2">
      <label>Check-in<input type="date" name="check_in" value="${esc(d.check_in || "")}" required></label>
      <label>Check-out<input type="date" name="check_out" value="${esc(d.check_out || "")}" required></label>
    </div>
    <label>Room type
      <select name="room_type_id" required>
        ${types.map((t) => `<option value="${t.id}" data-rate="${t.base_rate}" ${guess && guess.id === t.id ? "selected" : ""}>${esc(t.name)}${t.base_rate ? " — " + money(t.base_rate) + "/night" : ""}</option>`).join("")}
      </select>
    </label>
    <div class="grid-2">
      <label>Nightly rate (${esc(p.currency || "")})<input type="number" name="nightly_rate" min="0" step="0.01" value="${guess ? guess.base_rate : ""}" required></label>
      <label>Rooms<input type="number" name="rooms" min="1" max="30" value="${Number(d.rooms) || 1}" required></label>
    </div>
    <p class="g-meta" style="margin:4px 0 0">Change the rate for a corporate or negotiated price. One reservation is created per room.
      The guest is matched by WhatsApp number, or created.</p>`,
    async (fd, close) => {
      const out = await api(`/api/requests/${r.id}/convert`, { method: "POST", body: Object.fromEntries(fd) });
      close(); updateRequestBadge(); renderRequests();
      confirmOnWhatsApp(out);
    }, "Create reservation");
  const modal = $("#modal-root");
  $('[name="room_type_id"]', modal).addEventListener("change", (e) => {
    $('[name="nightly_rate"]', modal).value = e.target.selectedOptions[0]?.dataset.rate || "";
  });
}

// Step after booking: send the guest a ready-written confirmation on WhatsApp.
function confirmOnWhatsApp(b) {
  const p = currentProperty();
  const nice = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
  const rooms = b.codes.length;
  const text = [
    `Dear ${b.guest_name || "guest"},`,
    ``,
    `Thank you for choosing ${p.name}. Your booking is confirmed:`,
    `• Booking no.: ${b.codes.join(", ")}`,
    `• Check-in: ${nice(b.check_in)} (from 2:00 pm)`,
    `• Check-out: ${nice(b.check_out)} (by 12:00 noon)`,
    `• ${rooms > 1 ? rooms + " × " : ""}${b.room_type} · ${b.nights} night${b.nights > 1 ? "s" : ""}`,
    `• Rate: ${money(b.nightly_rate)} per night · total ${money(b.total)}`,
    b.extras ? `• Arranged: ${b.extras}` : "",
    ``,
    `Payment: US Dollars or Sudanese Pounds at reception, or bank transfer to:`,
    `${p.bank_account_name || p.name} · Account no. ${p.bank_account_number || "(ask reception)"} · reference ${b.codes[0]}`,
    ``,
    `Please bring your passport or ID for registration. Reply here if your plans change.`,
    ``,
    `حجزك مؤكد. رقم الحجز: ${b.codes.join("، ")} · نتطلع لاستقبالك.`,
    `${p.name}`,
  ].filter((x, i, a) => !(x === "" && a[i - 1] === "")).filter((x) => x !== null).join("\n");
  const digits = String(b.whatsapp || "").replace(/\D/g, "");
  openModal("Reservation created", `
    <p style="margin-top:0">Booking <b>${esc(b.codes.join(", "))}</b> for ${esc(b.guest_name || "the guest")} · total <b>${money(b.total)}</b>.</p>
    <label>Confirmation message (edit if needed)<textarea name="msg" rows="12">${esc(text)}</textarea></label>
    ${digits ? "" : `<p class="g-meta">This request has no WhatsApp number. Copy the message and send it another way.</p>`}`,
    async (fd, close) => {
      const msg = fd.get("msg");
      if (digits) window.open(`https://wa.me/${digits}?text=${encodeURIComponent(msg)}`, "_blank", "noopener");
      else await navigator.clipboard?.writeText(msg).catch(() => {});
      close(); toast(digits ? "WhatsApp opened with the confirmation" : "Message copied");
    }, digits ? "Send on WhatsApp" : "Copy message");
}

// Demo server: show a banner so nobody mistakes it for the live system.
fetch("/api/public/demo").then((r) => r.json())
  .then((d) => { if (d.demo) $("#demo-banner").classList.remove("hidden"); }).catch(() => {});

boot();

// ---------------------------------------------------------------- housekeeping
async function renderHousekeeping() {
  const root = $("#page-housekeeping");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const rooms = await api(`/api/properties/${p.id}/rooms`);
  const groups = { dirty: [], clean: [], inspected: [] };
  rooms.forEach((r) => groups[r.housekeeping]?.push(r));

  const chip = (r) => `
    <div class="hk-chip hk-${r.housekeeping}">
      <strong>${esc(r.number)}</strong>
      <span>${esc(r.room_type_name)}</span>
      <span class="badge badge-${r.status}">${esc(r.status.replace(/_/g, " "))}</span>
      <div class="row-actions">
        ${r.housekeeping !== "clean" ? `<button class="btn btn-small" data-hk="clean" data-id="${r.id}">Clean</button>` : ""}
        ${r.housekeeping !== "inspected" ? `<button class="btn btn-small" data-hk="inspected" data-id="${r.id}">Inspected</button>` : ""}
        ${r.housekeeping !== "dirty" ? `<button class="btn btn-small" data-hk="dirty" data-id="${r.id}">Dirty</button>` : ""}
      </div>
    </div>`;

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Housekeeping</h2>
      <p class="page-sub">${esc(p.name)} · ${groups.dirty.length} to clean, ${groups.clean.length} clean, ${groups.inspected.length} inspected</p></div>
    </div>
    <div class="panel"><h3>Needs cleaning (${groups.dirty.length})</h3>
      <div class="hk-grid">${groups.dirty.map(chip).join("") || '<p class="empty">Nothing to clean — great work.</p>'}</div></div>
    <div class="panel"><h3>Clean (${groups.clean.length})</h3>
      <div class="hk-grid">${groups.clean.map(chip).join("") || '<p class="empty">None</p>'}</div></div>
    <div class="panel"><h3>Inspected (${groups.inspected.length})</h3>
      <div class="hk-grid">${groups.inspected.map(chip).join("") || '<p class="empty">None</p>'}</div></div>`;

  root.querySelectorAll("[data-hk]").forEach((b) =>
    b.addEventListener("click", async () => {
      await api(`/api/rooms/${b.dataset.id}`, { method: "PUT", body: { housekeeping: b.dataset.hk } });
      renderHousekeeping();
    }));
}

// ---------------------------------------------------------------- accounts
async function renderAccounts() {
  const root = $("#page-accounts");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + "01";
  const from = root.dataset.from || monthStart;
  const to = root.dataset.to || today;
  const d = await api(`/api/properties/${p.id}/reports/summary?from=${from}&to=${to}`);

  root.innerHTML = `
    <div class="page-head">
      <div><h2>Accounts</h2><p class="page-sub">${esc(p.name)} · ${esc(from)} → ${esc(to)}</p></div>
    </div>
    <div class="toolbar">
      <label>From<input type="date" id="acc-from" value="${esc(from)}"></label>
      <label>To<input type="date" id="acc-to" value="${esc(to)}"></label>
      <button class="btn btn-primary" id="acc-run">Update</button>
    </div>
    <div class="cards">
      <div class="stat-card accent"><div class="stat-label">Collected</div>
        <div class="stat-value">${money(d.collected.amount)}</div>
        <div class="stat-label">${d.collected.count} payment(s)</div></div>
      <div class="stat-card"><div class="stat-label">Booked revenue (stays starting in period)</div>
        <div class="stat-value">${money(d.booked_revenue.amount)}</div>
        <div class="stat-label">${d.booked_revenue.count} reservation(s)</div></div>
      <div class="stat-card"><div class="stat-label">Outstanding balances</div>
        <div class="stat-value">${money(d.outstanding_total)}</div>
        <div class="stat-label">${d.outstanding.length} reservation(s)</div></div>
    </div>
    <div class="panel"><h3>Payments by method</h3>
      <table><thead><tr><th>Method</th><th>Payments</th><th>Amount</th></tr></thead><tbody>
        ${d.by_method.length ? d.by_method.map((m) => `
          <tr><td>${esc(METHOD_LABEL[m.method] || m.method)} · ${esc(m.currency)}</td><td>${m.count}</td>
            <td>${m.currency !== (currentProperty()?.currency || "USD") ? `${Number(m.amount_original).toLocaleString()} ${esc(m.currency)} <small class="g-meta">≈ ${money(m.amount)}</small>` : money(m.amount)}</td></tr>`).join("")
        : '<tr><td colspan="3" class="empty">No payments in this period.</td></tr>'}
      </tbody></table></div>
    <div class="panel"><h3>Outstanding balances</h3>
      <table><thead><tr><th>Code</th><th>Guest</th><th>Dates</th><th>Status</th><th>Total</th><th>Paid</th><th>Balance</th></tr></thead><tbody>
        ${d.outstanding.length ? d.outstanding.map((o) => `
          <tr><td>${esc(o.code)}</td><td>${esc(o.guest_name)}</td>
          <td>${esc(o.check_in)} → ${esc(o.check_out)}</td>
          <td><span class="badge badge-${o.status}">${esc(o.status.replace(/_/g, " "))}</span></td>
          <td>${money(o.total)}</td><td>${money(o.paid)}</td><td><strong>${money(o.balance)}</strong></td></tr>`).join("")
        : '<tr><td colspan="7" class="empty">Nothing outstanding — all paid up.</td></tr>'}
      </tbody></table></div>`;

  $("#acc-run").addEventListener("click", () => {
    root.dataset.from = $("#acc-from").value;
    root.dataset.to = $("#acc-to").value;
    renderAccounts();
  });
}

// ---------------------------------------------------------------- activity
async function renderActivity() {
  const root = $("#page-activity");
  const p = currentProperty();
  if (!p) { root.innerHTML = ""; return; }
  const log = await api(`/api/properties/${p.id}/activity`);
  const labels = {
    booking_created: "Booking created", online_booking: "Online booking",
    check_in: "Check-in", check_out: "Check-out",
    cancelled: "Cancelled", payment: "Payment",
  };
  root.innerHTML = `
    <div class="page-head"><div><h2>Activity</h2>
      <p class="page-sub">${esc(p.name)} · everything that happened, newest first</p></div></div>
    <div class="panel">
      <table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead><tbody>
        ${log.length ? log.map((a) => `
          <tr><td>${esc(a.created_at)}</td><td>${esc(a.actor)}</td>
          <td><span class="badge badge-${a.action === "cancelled" ? "cancelled" : a.action === "payment" ? "checked_in" : "booked"}">${esc(labels[a.action] || a.action)}</span></td>
          <td>${esc(a.details || "")}</td></tr>`).join("")
        : '<tr><td colspan="4" class="empty">No activity yet.</td></tr>'}
      </tbody></table></div>`;
}

// ---------------------------------------------------------------- edit reservation
function editReservationModal(r) {
  openModal(`Edit — ${r.code}`, `
    <div class="grid-2">
      <label>Check-in<input type="date" name="check_in" value="${esc(r.check_in)}" required></label>
      <label>Check-out<input type="date" name="check_out" value="${esc(r.check_out)}" required></label>
    </div>
    <div class="grid-2">
      <label>Nightly rate<input type="number" name="nightly_rate" min="0" step="0.01" value="${r.nightly_rate}"></label>
      <label>Adults<input type="number" name="adults" min="1" value="${r.adults}"></label>
    </div>
    <label>Notes<textarea name="notes" rows="2">${esc(r.notes || "")}</textarea></label>`,
    async (fd, close) => {
      const out = await api(`/api/reservations/${r.id}`, {
        method: "PUT",
        body: {
          check_in: fd.get("check_in"), check_out: fd.get("check_out"),
          nightly_rate: Number(fd.get("nightly_rate")),
          adults: Number(fd.get("adults")), notes: fd.get("notes"),
        },
      });
      close(); toast(`Updated — new total ${money(out.total)}`); refreshPage();
    });
}

// ---------------------------------------------------------------- invoice printing
// Browsers block windows opened after waiting for data, so open first, fill after.
function openPrintWindow() {
  const w = window.open("", "_blank");
  if (!w) { toast("Allow pop-ups for this site to print", true); return null; }
  w.document.write('<p style="font-family:sans-serif;padding:40px;color:#555">Preparing…</p>');
  return w;
}

async function printInvoice(id) {
  const w = openPrintWindow(); if (!w) return;
  let f;
  try { f = await api(`/api/reservations/${id}/folio`); } catch (e) { w.close(); throw e; }
  const rows = f.payments.map((p) => {
    const cur = p.currency || f.currency;
    const shown = cur !== f.currency
      ? `${Number(p.amount_original).toLocaleString()} ${esc(cur)} <span class="muted">(= ${Number(p.amount).toLocaleString()} ${esc(f.currency)})</span>`
      : `${Number(p.amount_original ?? p.amount).toLocaleString()} ${esc(cur)}`;
    return `<tr><td>${esc(p.paid_at.slice(0, 10))}</td><td>${esc(METHOD_LABEL[p.method] || p.method)}${p.reference ? " · " + esc(p.reference) : ""}</td>
    <td style="text-align:right">${shown}</td></tr>`;
  }).join("");
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><title>Invoice ${esc(f.code)}</title>
  <style>
    body { font-family: Georgia, serif; color: #1c2321; max-width: 700px; margin: 40px auto; padding: 0 20px; }
    .head { display: flex; justify-content: space-between; border-bottom: 3px solid #b98a2f; padding-bottom: 16px; }
    h1 { font-size: 22px; margin: 0; } h2 { font-size: 15px; margin: 24px 0 8px; }
    .muted { color: #666; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    td, th { padding: 8px 6px; border-bottom: 1px solid #ddd; text-align: left; }
    .totals td { font-size: 15px; } .grand { font-weight: bold; font-size: 17px; }
    @media print { .noprint { display: none; } }
  </style></head><body>
  <div class="head">
    <div><h1>${esc(f.property_name)}</h1>
      <div class="muted">${esc(f.property_address || "")}<br>${esc(f.property_phone || "")}</div></div>
    <div style="text-align:right"><h1>INVOICE</h1>
      <div class="muted">${esc(f.code)}<br>${new Date().toISOString().slice(0, 10)}</div></div>
  </div>
  <h2>Guest</h2>
  <div>${esc(f.guest_name)}${f.guest_phone ? " · " + esc(f.guest_phone) : ""}${f.guest_email ? " · " + esc(f.guest_email) : ""}</div>
  <h2>Stay</h2>
  <table>
    <tr><th>Room type</th><th>Room</th><th>Check-in</th><th>Check-out</th><th>Nights</th><th style="text-align:right">Rate/night</th></tr>
    <tr><td>${esc(f.room_type_name)}</td><td>${esc(f.room_number || "—")}</td>
      <td>${esc(f.check_in)}</td><td>${esc(f.check_out)}</td><td>${f.nights}</td>
      <td style="text-align:right">${Number(f.nightly_rate).toLocaleString()} ${esc(f.currency)}</td></tr>
  </table>
  <h2>Payments</h2>
  <table>${rows || '<tr><td class="muted">No payments recorded</td></tr>'}</table>
  <table class="totals" style="margin-top:18px">
    <tr><td>Total for stay</td><td style="text-align:right">${Number(f.total).toLocaleString()} ${esc(f.currency)}</td></tr>
    <tr><td>Paid</td><td style="text-align:right">${Number(f.paid).toLocaleString()} ${esc(f.currency)}</td></tr>
    <tr class="grand"><td>Balance due</td><td style="text-align:right">${Number(f.balance).toLocaleString()} ${esc(f.currency)}</td></tr>
  </table>
  ${f.bank_account_number ? `<h2>Bank transfer</h2>
  <div class="muted">Account name: <b>${esc(f.bank_account_name || "")}</b> · Account no.: <b>${esc(f.bank_account_number)}</b><br>
    We accept US Dollars, Sudanese Pounds and bank transfer. Please quote ${esc(f.code)} as the reference.</div>` : ""}
  <p class="muted" style="margin-top:30px">Thank you for staying with us.</p>
  <button class="noprint" onclick="window.print()" style="margin-top:16px;padding:10px 22px">Print</button>
  <script>setTimeout(function(){ window.print(); }, 300);<\/script>
  </body></html>`);
  w.document.close();
}

// Receipt for one payment (what the guest takes away).
async function printReceipt(resId, paymentId) {
  const w = openPrintWindow(); if (!w) return;
  let f;
  try { f = await api(`/api/reservations/${resId}/folio`); } catch (e) { w.close(); throw e; }
  const p = f.payments.find((x) => x.id === paymentId);
  if (!p) { w.close(); return toast("Payment not found", true); }
  const cur = p.currency || f.currency;
  const given = Number(p.amount_original ?? p.amount).toLocaleString();
  const paidUpTo = f.payments.filter((x) => x.id <= p.id).reduce((s, x) => s + x.amount, 0);
  const balanceAfter = Math.max(0, f.total - paidUpTo);
  const no = `R-${String(p.id).padStart(6, "0")}`;
  w.document.open();
  w.document.write(`<!DOCTYPE html><html><head><title>Receipt ${no}</title>
  <style>
    @page { size: A5; margin: 12mm; }
    body { font-family: Georgia, serif; color: #0B1F3A; max-width: 520px; margin: 30px auto; padding: 0 18px; }
    .head { text-align: center; border-bottom: 3px double #C9A45C; padding-bottom: 12px; }
    h1 { font-size: 22px; margin: 0; letter-spacing: .04em; } .muted { color: #5A6478; font-size: 12.5px; }
    .title { display: flex; justify-content: space-between; align-items: baseline; margin: 18px 0 6px; }
    .title b { font-size: 20px; letter-spacing: .12em; } .ar { font-family: Tahoma, sans-serif; direction: rtl; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 8px; }
    td { padding: 8px 4px; border-bottom: 1px solid #E3DED3; vertical-align: top; } td:first-child { color: #5A6478; width: 42%; }
    .amount { font-size: 24px; font-weight: bold; text-align: center; border: 2px solid #0B1F3A; border-radius: 8px; padding: 12px; margin: 16px 0; }
    .sign { display: flex; justify-content: space-between; gap: 30px; margin-top: 46px; font-size: 12.5px; }
    .sign div { flex: 1; border-top: 1px solid #0B1F3A; padding-top: 6px; text-align: center; }
    @media print { .noprint { display: none; } body { margin: 0 auto; } }
  </style></head><body>
  <div class="head"><h1>${esc(f.property_name)}</h1>
    <div class="muted">${esc(f.property_address || "")}<br>${esc(f.property_phone || "")}</div></div>
  <div class="title"><b>RECEIPT</b><span class="ar">إيصال استلام</span></div>
  <div class="muted">No. ${no} · ${esc(p.paid_at.slice(0, 16).replace("T", " "))}</div>
  <div class="amount">${given} ${esc(cur)}${cur !== f.currency ? `<div class="muted" style="font-weight:normal">= ${Number(p.amount).toLocaleString()} ${esc(f.currency)} at ${Number(p.fx_rate).toLocaleString()} ${esc(cur)} per ${esc(f.currency)}</div>` : ""}</div>
  <table>
    <tr><td>Received from</td><td>${esc(f.guest_name)}</td></tr>
    <tr><td>For booking</td><td>${esc(f.code)}${f.room_number ? " · Room " + esc(f.room_number) : ""}<br><span class="muted">${esc(f.check_in)} → ${esc(f.check_out)}</span></td></tr>
    <tr><td>Paid by</td><td>${esc(METHOD_LABEL[p.method] || p.method)}${p.method === "bank_transfer" && f.bank_account_number ? `<br><span class="muted">to ${esc(f.bank_account_name || "")} · ${esc(f.bank_account_number)}</span>` : ""}</td></tr>
    ${p.reference ? `<tr><td>Reference</td><td>${esc(p.reference)}</td></tr>` : ""}
    <tr><td>Stay total</td><td>${Number(f.total).toLocaleString()} ${esc(f.currency)}</td></tr>
    <tr><td>Balance after this payment</td><td><b>${balanceAfter.toLocaleString()} ${esc(f.currency)}</b></td></tr>
    <tr><td>Received by</td><td>${esc(state.user?.name || "")}</td></tr>
  </table>
  <div class="sign"><div>Cashier signature</div><div>Guest signature</div></div>
  <p class="muted" style="text-align:center;margin-top:26px">Thank you · شكراً لكم</p>
  <p class="noprint" style="text-align:center"><button onclick="window.print()" style="padding:10px 22px">Print</button></p>
  <script>setTimeout(function(){ window.print(); }, 300);<\/script>
  </body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- settings
async function renderSettings() {
  const root = $("#page-settings");
  const isAdmin = state.user.role === "admin";
  let usersHTML = "";
  if (isAdmin) {
    const users = await api("/api/users");
    usersHTML = `
      <div class="panel">
        <h3>Staff accounts</h3>
        <table><thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead><tbody>
          ${users.map((u) => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td>
            <td><span class="badge badge-booked">${esc(u.role)}</span></td></tr>`).join("")}
        </tbody></table>
        <div style="margin-top:12px"><button class="btn btn-primary" id="user-new">Add staff account</button></div>
      </div>`;
  }
  root.innerHTML = `
    <div class="page-head"><div><h2>Settings</h2>
      <p class="page-sub">Signed in as ${esc(state.user.name)} (${esc(state.user.role)})</p></div></div>
    <div class="panel">
      <h3>Change my password</h3>
      <form id="pw-form" style="max-width:380px">
        <label>Current password<input type="password" name="current" required autocomplete="current-password"></label>
        <label>New password (min 8 characters)<input type="password" name="next" minlength="8" required autocomplete="new-password"></label>
        <button class="btn btn-primary" type="submit">Update password</button>
      </form>
    </div>
    ${usersHTML}`;

  $("#pw-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api("/api/auth/change-password", { method: "POST",
        body: { current: fd.get("current"), next: fd.get("next") } });
      toast("Password updated"); e.target.reset();
    } catch (err) { toast(err.message, true); }
  });

  if (isAdmin) $("#user-new")?.addEventListener("click", () =>
    openModal("Add staff account", `
      <label>Name<input name="name" required></label>
      <label>Email<input type="email" name="email" required></label>
      <label>Password (min 8 characters)<input type="password" name="password" minlength="8" required></label>
      <label>Role
        <select name="role">
          <option value="staff">Staff</option>
          <option value="manager">Manager</option>
          <option value="admin">Admin</option>
        </select>
      </label>`,
      async (fd, close) => {
        await api("/api/users", { method: "POST", body: Object.fromEntries(fd) });
        close(); toast("Staff account created"); renderSettings();
      }, "Create account"));
}
