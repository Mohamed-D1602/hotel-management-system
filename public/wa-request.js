// Shared engine for WhatsApp request forms (delegations, conference halls, restaurant).
// Works on any static host. Each form declares:
//   data-wa="…"                    WhatsApp number (digits only); contact.js sets it from one place
//   data-title="Conference hall request — Kanon Hotel Khartoum"
//   data-prefix="KC"               reference prefix
// Each control that should appear in the message has data-msg="Label".
// Checkboxes sharing a name are joined into one line. Required fields use `required`;
// a field with data-kind="phone" must have 8+ digits; data-after="<id>" means the date
// must be later than the date in that field (or the same day if data-after-same is set).
(function () {
  const $ = (s, r = document) => r.querySelector(s);
  const form = $("form[data-wa]");
  if (!form) return;

  const iso = (d) => d.toISOString().slice(0, 10);
  const today = iso(new Date());
  const nice = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-GB",
    { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

  // Dates can't be in the past; default empty date fields to today where asked.
  form.querySelectorAll('input[type="date"]').forEach((el) => {
    el.min = today;
    if (el.dataset.default === "today" && !el.value) el.value = today;
    if (el.dataset.default === "tomorrow" && !el.value) el.value = iso(new Date(Date.now() + 86400000));
  });
  form.querySelectorAll("input[data-after]").forEach((el) => {
    const ref = document.getElementById(el.dataset.after);
    const sync = () => {
      if (!ref.value) return;
      const next = el.dataset.afterSame !== undefined ? ref.value
        : iso(new Date(Date.parse(ref.value) + 86400000));
      el.min = next;
      if ((el.required && !el.value) || (el.value && el.value < next)) el.value = next;
    };
    ref.addEventListener("change", sync); sync();
  });

  // Values passed in the address, e.g. ?hall=Dan%20Hall
  new URLSearchParams(location.search).forEach((v, k) => {
    const el = form.elements[k];
    if (el && "value" in el && el.type !== "checkbox") el.value = v;
  });

  const labelOf = (el) => el.dataset.msg || (el.closest("label")?.firstChild?.textContent || el.name).trim();
  const valueOf = (el) => {
    if (el.type === "date" && el.value) return nice(el.value);
    if (el.tagName === "SELECT") return el.value === "" ? "" : (el.options[el.selectedIndex]?.text || "");
    return el.value.trim();
  };

  function validate() {
    for (const el of form.querySelectorAll("[required]")) {
      if (!el.value.trim()) return [`Please fill in: ${labelOf(el)}.`, el];
    }
    for (const el of form.querySelectorAll('[data-kind="phone"]')) {
      if (el.value.trim() && el.value.replace(/\D/g, "").length < 8)
        return ["Please enter the WhatsApp number with country code.", el];
    }
    for (const el of form.querySelectorAll('input[type="email"]')) {
      if (el.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(el.value.trim()))
        return ["Please check the email address.", el];
    }
    for (const el of form.querySelectorAll("input[data-after]")) {
      const ref = document.getElementById(el.dataset.after);
      const ok = el.dataset.afterSame !== undefined ? el.value >= ref.value : el.value > ref.value;
      if (el.value && ref.value && !ok) return [`${labelOf(el)} must be after ${labelOf(ref)}.`, el];
    }
    for (const el of form.querySelectorAll('input[type="number"]')) {
      if (el.value && el.min && Number(el.value) < Number(el.min))
        return [`${labelOf(el)} must be at least ${el.min}.`, el];
    }
    return null;
  }

  function reference(prefix) {
    const d = new Date(), pad = (x) => String(x).padStart(2, "0");
    return `${prefix}-${String(d.getFullYear()).slice(2)}${pad(d.getMonth() + 1)}${pad(d.getDate())}-` +
      Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function message(ref) {
    const out = [`*${form.dataset.title}*`, `Reference: ${ref}`];
    form.querySelectorAll("fieldset").forEach((fs) => {
      const lines = [];
      const seenGroups = new Set();
      fs.querySelectorAll("[data-msg], input[type=checkbox][name]").forEach((el) => {
        if (el.type === "checkbox") {
          if (seenGroups.has(el.name)) return;
          seenGroups.add(el.name);
          const ticked = [...fs.querySelectorAll(`input[type=checkbox][name="${el.name}"]:checked`)].map((c) => c.value);
          const group = fs.querySelector(`[data-group="${el.name}"]`);
          if (ticked.length) lines.push(`${group ? group.dataset.groupLabel : el.name}: ${ticked.join(", ")}`);
          return;
        }
        const v = valueOf(el);
        if (v) lines.push(`${labelOf(el)}: ${v}`);
      });
      if (lines.length) out.push("", ...lines);
    });
    out.push("", "Please confirm. Thank you.");
    return out.join("\n");
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const errBox = $("#req-error");
    errBox.textContent = "";
    const problem = validate();
    if (problem) { errBox.textContent = problem[0]; problem[1].focus(); return; }

    const ref = reference(form.dataset.prefix || "KR");
    const text = message(ref);
    const url = `https://wa.me/${form.dataset.wa}?text=${encodeURIComponent(text)}`;
    if (window.kanonSaveRequest) window.kanonSaveRequest({ type: form.dataset.type || "other", ref, message: text });
    $("#done-ref").textContent = ref;
    $("#done-link").href = url;
    $("#req-done").hidden = false;
    window.open(url, "_blank", "noopener");
    $("#req-done").scrollIntoView({ behavior: "smooth", block: "center" });
  });

  const year = $("#year");
  if (year) year.textContent = new Date().getFullYear();
})();
