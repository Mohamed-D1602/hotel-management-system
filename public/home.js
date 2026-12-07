// Kanon Hotel — marketing home page behaviour: default dates and the English / Arabic toggle.
(function () {
  const $ = (s) => document.querySelector(s);

  // Default dates: tonight → tomorrow; check-out always after check-in
  const iso = (d) => d.toISOString().slice(0, 10);
  const today = iso(new Date());
  const inEl = $("#home-in"), outEl = $("#home-out");
  inEl.value = today; inEl.min = today;
  outEl.value = iso(new Date(Date.now() + 86400000)); outEl.min = outEl.value;
  inEl.addEventListener("change", () => {
    const next = iso(new Date(Date.parse(inEl.value) + 86400000));
    outEl.min = next;
    if (outEl.value <= inEl.value) outEl.value = next;
  });

  $("#year").textContent = new Date().getFullYear();

  // ---------------- English / Arabic ----------------
  // English is written in the page; each element carries its Arabic in data-ar (text),
  // data-ar-html (text with a link or emphasis), data-ar-alt and data-ar-aria.
  const store = {
    get() { try { return localStorage.getItem("kanon_lang"); } catch { return null; } },
    set(v) { try { localStorage.setItem("kanon_lang", v); } catch { /* private mode: not remembered */ } },
  };
  const swap = (el, attr, read, write) => {
    const key = "en" + attr;
    if (el.dataset[key] === undefined) el.dataset[key] = read(el);
    return key;
  };

  function apply(lang) {
    const ar = lang === "ar";
    document.documentElement.lang = ar ? "ar" : "en";
    document.documentElement.dir = ar ? "rtl" : "ltr";
    document.title = ar ? "فندق كانون الخرطوم — مرحباً بعودتك إلى الخرطوم" : "Kanon Hotel Khartoum — Welcome back to Khartoum";

    document.querySelectorAll("[data-ar]").forEach((el) => {
      const k = swap(el, "Text", (e) => e.textContent);
      el.textContent = ar ? el.dataset.ar : el.dataset[k];
    });
    document.querySelectorAll("[data-ar-html]").forEach((el) => {
      const k = swap(el, "Html", (e) => e.innerHTML);
      el.innerHTML = ar ? el.dataset.arHtml : el.dataset[k];
    });
    document.querySelectorAll("[data-ar-alt]").forEach((el) => {
      const k = swap(el, "Alt", (e) => e.alt);
      el.alt = ar ? el.dataset.arAlt : el.dataset[k];
    });
    document.querySelectorAll("[data-ar-aria]").forEach((el) => {
      const k = swap(el, "Aria", (e) => e.getAttribute("aria-label") || "");
      el.setAttribute("aria-label", ar ? el.dataset.arAria : el.dataset[k]);
    });
    // The second-language slogan lines: Arabic under English, English under Arabic
    document.querySelectorAll("[data-alt]").forEach((el) => {
      el.lang = ar ? "en" : "ar";
      el.dir = ar ? "ltr" : "rtl";
    });

    const t = $("#lang-toggle");
    t.textContent = ar ? "English" : "العربية";
    t.lang = ar ? "en" : "ar";
    t.setAttribute("aria-label", ar ? "Show this page in English" : "عرض الصفحة بالعربية");
  }

  const fromUrl = new URLSearchParams(location.search).get("lang");
  let lang = fromUrl === "ar" || fromUrl === "en" ? fromUrl : (store.get() || "en");
  if (lang !== "en") apply(lang);
  $("#lang-toggle").addEventListener("click", () => {
    lang = lang === "ar" ? "en" : "ar";
    store.set(lang);
    apply(lang);
  });
})();
