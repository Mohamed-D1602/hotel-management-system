// Guest registration card.
//   /admin/registration.html?id=<reservation id>  → filled from the reservation, saved online
//   /admin/registration.html?blank=1               → empty card to print for walk-ins
(function () {
  const $ = (s) => document.querySelector(s);
  const form = $("#reg-form");
  const params = new URLSearchParams(location.search);
  const id = Number(params.get("id"));
  const blank = params.get("blank") === "1" || !id;
  const fromCheckIn = params.get("checkin") === "1";
  const token = localStorage.getItem("hms_token");

  const status = (msg, err) => { const s = $("#status"); s.textContent = msg; s.classList.toggle("err", !!err); };
  const fmtReg = (n) => { const s = String(n).padStart(5, "0"); return `${s.slice(0, 3)} ${s.slice(3)}`; };

  if (!token) { location.replace("/staff"); return; }

  // Empty date/time boxes would print as "--:--": show them as blank lines instead.
  const swapped = [];
  window.addEventListener("beforeprint", () => {
    form.querySelectorAll('input[type="date"], input[type="time"]').forEach((el) => {
      if (!el.value) { swapped.push([el, el.type]); el.type = "text"; }
    });
  });
  window.addEventListener("afterprint", () => {
    while (swapped.length) { const [el, t] = swapped.pop(); el.type = t; }
  });

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || "GET",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { localStorage.removeItem("hms_token"); location.replace("/staff"); }
    if (!res.ok) throw new Error(data.error || "Request failed");
    return data;
  }

  function fill(data) {
    Object.entries(data || {}).forEach(([k, v]) => {
      const els = form.querySelectorAll(`[name="${k}"]`);
      els.forEach((el) => {
        if (el.type === "radio") el.checked = el.value === v;
        else el.value = v ?? "";
      });
    });
  }

  function collect() {
    const out = {};
    new FormData(form).forEach((v, k) => { out[k] = v; });
    return out;
  }

  async function save() {
    if (!form.guest_name.value.trim()) { status("Guest name is required", true); form.guest_name.focus(); return false; }
    status("Saving…");
    const r = await api(`/api/reservations/${id}/registration`, { method: "PUT", body: collect() });
    $("#reg-no").textContent = fmtReg(r.reg_no);
    status(`Saved · Reg. No. ${fmtReg(r.reg_no)}${fromCheckIn ? " · next: take the deposit (top left)" : ""}`);
    return true;
  }

  if (blank) {
    document.title = "Blank registration card — Kanon Hotel";
    $("#btn-save").disabled = true;
    $("#btn-print").textContent = "Print blank card";
    $("#reg-no").textContent = "";
    status("Blank card for walk-ins: print, fill by hand, enter it online later");
    $("#btn-print").addEventListener("click", () => window.print());
    return;
  }

  api(`/api/reservations/${id}/registration`)
    .then((d) => {
      fill(d.data);
      if (!d.saved && !form.arrival_time.value && d.reservation.status === "checked_in") {
        const now = new Date();
        form.arrival_time.value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      }
      if (d.reservation.property_name) $("#h-name").textContent = d.reservation.property_name.replace(/ Khartoum$/, "");
      $("#reg-no").textContent = d.reg_no ? fmtReg(d.reg_no) : "(on save)";
      status(fromCheckIn ? `✓ Checked in${d.data.room_no ? " to room " + d.data.room_no : ""}. Check the details with the guest, then Save & print for signing.`
        : d.saved ? `Reg. No. ${fmtReg(d.reg_no)} · last saved ${d.updated_at} UTC`
                  : `New card for reservation ${d.reservation.code}: check the details and save`);
      if (fromCheckIn) {
        const back = document.querySelector(".tb-link");
        back.href = `/admin/#deposit=${id}:${encodeURIComponent(d.reservation.code)}`;
        back.textContent = "Next: take deposit →";
      }
    })
    .catch((e) => status(e.message, true));

  $("#btn-save").addEventListener("click", () => save().catch((e) => status(e.message, true)));
  $("#btn-print").addEventListener("click", async () => {
    try { if (await save()) window.print(); } catch (e) { status(e.message, true); }
  });
})();
