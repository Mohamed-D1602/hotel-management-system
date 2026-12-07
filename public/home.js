// Kanon Hotels — marketing home page behaviour.
(function () {
  const $ = (s) => document.querySelector(s);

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

  $("#year").textContent = new Date().getFullYear();
})();
