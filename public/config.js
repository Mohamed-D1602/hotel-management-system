// Where the hotel server (the back office + booking API) runs.
//
// On the Node server itself everything is on one address, so this stays empty.
// On GitHub Pages (static only) the website talks to the server online:
// put the Render address below, e.g. "https://kanon-hotels.onrender.com" (no slash at the end).
(function () {
  var RENDER_URL = "https://kanon-hotels.onrender.com";
  window.KANON_API = /github\.io$/.test(location.hostname) ? RENDER_URL : "";
  window.KANON_STATIC_ONLY = /github\.io$/.test(location.hostname) && !RENDER_URL;
})();
