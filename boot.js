/* Final✅️ boot: Content Security Policy for the web version, then service worker.
   Inside the Android app the native layer serves the files and sets its own policy,
   so the meta policy and the service worker are skipped there. */
(function () {
  var native = false;
  try { native = !!(window.FinalCheckNative && window.FinalCheckNative.isNative()); } catch (e) { native = false; }
  if (!native) {
    var m = document.createElement("meta"); m.httpEquiv = "Content-Security-Policy";
    m.content = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https://www.courtlistener.com https://api.uspto.gov blob: data:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
    document.head.appendChild(m);
  }
  window.addEventListener("load", function () {
    if (native) return;
    if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(function () { });
  });
})();
