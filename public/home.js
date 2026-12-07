// Kanon Hotels — marketing home page behaviour.
(function () {
  const $ = (s) => document.querySelector(s);

  // On GitHub Pages with no hotel server configured yet: keep visitors on this page instead of sending them to booking pages that cannot work.
  const preview = window.KANON_STATIC_ONLY;
  if (preview) {
    document.querySelectorAll('a[href="book"]').forEach((a) => a.setAttribute("href", "#rooms"));
    $(".search").addEventListener("submit", (e) => {
      e.preventDefault();
      $("#rooms").scrollIntoView({ behavior: "smooth" });
    });
  }

  // Hero slideshow
  const slides = document.querySelectorAll(".hero-media .slide");
  if (slides.length > 1) {
    let i = 0;
    setInterval(() => {
      slides[i].classList.remove("active");
      i = (i + 1) % slides.length;
      slides[i].classList.add("active");
    }, 6000);
  }

  // Default dates: tonight → tomorrow
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const inEl = $("#home-in"), outEl = $("#home-out");
  inEl.value = today; inEl.min = today;
  outEl.value = tomorrow; outEl.min = tomorrow;
  inEl.addEventListener("change", () => {
    const next = new Date(new Date(inEl.value).getTime() + 86400000).toISOString().slice(0, 10);
    outEl.min = next;
    if (outEl.value <= inEl.value) outEl.value = next;
  });

  // Hotel list from the live system (the search form hands it to /book)
  fetch((window.KANON_API || "") + "/api/public/properties")
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((props) => {
      if (!Array.isArray(props) || !props.length) return;
      const sel = $("#home-hotel");
      sel.innerHTML = "";
      props.forEach((p) => {
        const o = document.createElement("option");
        o.value = p.id;
        o.textContent = p.name;
        sel.appendChild(o);
      });
    })
    .catch(() => { /* keep the static option */ });

  $("#year").textContent = new Date().getFullYear();
})();
