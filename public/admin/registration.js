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
    status(`Saved · Reg. No. ${fmtReg(r.reg_no)}${docs.length ? "" : " · ⚠ no ID copy yet (below)"}${fromCheckIn ? " · next: take the deposit (top left)" : ""}`);
    if (!docs.length) $("#idcopy").scrollIntoView({ behavior: "smooth" });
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
      $("#idcopy").hidden = false;
      $("#id-guest").textContent = `${d.data.guest_name || ""} · Reservation ${d.reservation.code}`;
      loadDocs().catch((e) => idMsg(e.message, true));
      if (!d.saved && !form.arrival_time.value && d.reservation.status === "checked_in") {
        const now = new Date();
        form.arrival_time.value = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      }
      if (d.reservation.property_name) $("#h-name").textContent = d.reservation.property_name.replace(/ Khartoum$/, "");
      $("#reg-no").textContent = d.reg_no ? fmtReg(d.reg_no) : "(on save)";
      status(fromCheckIn ? `✓ Checked in${d.data.room_no ? " to room " + d.data.room_no : ""}. Check the details with the guest, add a copy of their ID (below), then Save & print for signing.`
        : d.saved ? `Reg. No. ${fmtReg(d.reg_no)} · last saved ${d.updated_at} UTC`
                  : `New card for reservation ${d.reservation.code}: check the details and save`);
      if (fromCheckIn) {
        const back = document.querySelector(".tb-link");
        back.href = `/admin/#deposit=${id}:${encodeURIComponent(d.reservation.code)}`;
        back.textContent = "Next: take deposit →";
      }
    })
    .catch((e) => status(e.message, true));

  // ---------------- copy of photo ID ----------------
  const idMsg = (t, err) => { const m = $("#id-msg"); m.textContent = t || ""; m.classList.toggle("err", !!err); };
  let docs = [];
  const blobUrls = [];
  async function fileUrl(docId) {
    const res = await fetch(`/api/documents/${docId}/file`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error("Could not load the ID copy");
    const u = URL.createObjectURL(await res.blob()); blobUrls.push(u); return u;
  }
  async function loadDocs() {
    docs = await api(`/api/reservations/${id}/documents`);
    const list = $("#id-list");
    blobUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
    $("#idcopy").dataset.empty = docs.length ? "0" : "1";
    if (!docs.length) {
      list.innerHTML = `<div class="id-empty">No ID copy yet — take a photo of the passport or ID, or upload a scan.<br>
        <span lang="ar">لا توجد صورة هوية بعد</span></div>`;
      return;
    }
    list.innerHTML = docs.map((d) => `
      <div class="id-item" data-doc="${d.id}">
        <header><b>${d.type_label} · ${d.side === "back" ? "back" : "front"}
          ${d.this_stay ? "" : `<span class="old">(from an earlier stay, ${d.created_at.slice(0, 10)})</span>`}</b>
          <span><span class="old">${d.created_at.slice(0, 16)} · ${d.uploaded_by || ""}</span>
          <button type="button" class="id-del" data-del="${d.id}">Remove</button></span></header>
        ${d.mime === "application/pdf" ? `<p><a href="#" data-pdf="${d.id}">Open PDF scan</a> <span class="old">(PDFs are not printed here; print them from the viewer)</span></p>`
          : `<img alt="${d.type_label} ${d.side}" data-img="${d.id}">`}
      </div>`).join("");
    for (const img of list.querySelectorAll("[data-img]")) img.src = await fileUrl(img.dataset.img);
    list.querySelectorAll("[data-pdf]").forEach((a) => a.addEventListener("click", async (e) => {
      e.preventDefault(); const w = window.open("", "_blank"); w.location = await fileUrl(a.dataset.pdf);
    }));
    list.querySelectorAll("[data-del]").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Remove this ID copy?")) return;
      await api(`/api/documents/${b.dataset.del}`, { method: "DELETE" }); idMsg("Removed"); loadDocs();
    }));
  }
  // Photos are shrunk to a sharp but small JPEG before upload (about 200–400 KB).
  function shrink(source, w, h) {
    const scale = Math.min(1, 1800 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * scale); c.height = Math.round(h * scale);
    c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  }
  async function upload(mime, dataUrl) {
    idMsg("Saving ID copy…");
    await api(`/api/reservations/${id}/documents`, { method: "POST",
      body: { doc_type: $("#id-type").value, side: $("#id-side").value, mime, data: dataUrl } });
    idMsg("✓ ID copy saved");
    if ($("#id-side").value === "front" && $("#id-type").value !== "passport") $("#id-side").value = "back";
    await loadDocs();
  }
  $("#id-file").addEventListener("change", async (e) => {
    const file = e.target.files[0]; e.target.value = "";
    if (!file) return;
    try {
      if (file.type === "application/pdf") {
        if (file.size > 5 * 1024 * 1024) return idMsg("PDF is too large (5 MB at most)", true);
        const dataUrl = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
        return await upload("application/pdf", dataUrl);
      }
      if (!file.type.startsWith("image/")) return idMsg("Choose a photo or a PDF", true);
      const img = new Image(); const u = URL.createObjectURL(file);
      await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("This image type cannot be read; try JPG or PNG")); img.src = u; });
      const dataUrl = shrink(img, img.naturalWidth, img.naturalHeight); URL.revokeObjectURL(u);
      await upload("image/jpeg", dataUrl);
    } catch (err) { idMsg(err.message, true); }
  });
  let stream = null;
  const stopCam = () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; $("#id-cam").hidden = true; };
  $("#id-camera").addEventListener("click", async () => {
    if (!navigator.mediaDevices?.getUserMedia) return $("#id-file").click();
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1920 } } });
      $("#id-video").srcObject = stream; $("#id-cam").hidden = false; idMsg("Hold the ID flat and fill the frame, then Capture");
    } catch { idMsg("No camera available here: use Upload file", true); $("#id-file").click(); }
  });
  $("#id-cam-close").addEventListener("click", () => { stopCam(); idMsg(""); });
  $("#id-snap").addEventListener("click", async () => {
    const v = $("#id-video");
    const dataUrl = shrink(v, v.videoWidth, v.videoHeight); stopCam();
    try { await upload("image/jpeg", dataUrl); } catch (err) { idMsg(err.message, true); }
  });

  $("#btn-save").addEventListener("click", () => save().catch((e) => status(e.message, true)));
  $("#btn-print").addEventListener("click", async () => {
    try { if (await save()) window.print(); } catch (e) { status(e.message, true); }
  });
})();
