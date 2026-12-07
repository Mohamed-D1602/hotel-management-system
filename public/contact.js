// ===== Kanon Hotels — public contact details =====
// Change the WhatsApp number HERE ONLY. Every page, button and request form uses it.
// Write it with the country code, e.g. "+249 91 239 0666".
window.KANON_CONTACT = {
  whatsapp: "+249 91 239 0666",
};

// Applies the number to all WhatsApp links and request forms on the page.
(function () {
  var shown = window.KANON_CONTACT.whatsapp;
  var digits = shown.replace(/\D/g, "");
  function apply() {
    document.querySelectorAll('a[href^="https://wa.me/"]').forEach(function (a) {
      a.href = a.href.replace(/wa\.me\/\d+/, "wa.me/" + digits);
      a.childNodes.forEach(function (n) {
        if (n.nodeType === 3) n.textContent = n.textContent.replace(/\+\d[\d ]{6,}\d/, shown);
      });
    });
    document.querySelectorAll("form[data-wa]").forEach(function (f) { f.dataset.wa = digits; });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", apply);
  else apply();
})();
