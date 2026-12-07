/* Final✅️ boot: locked-down Content Security Policy. The app ships inside the
   Android APK and loads from the local asset host, so there is no service worker
   and no network code beyond the optional research lookups and the optional
   AI features the user turns on with their own key. */
(function () {
  var m = document.createElement("meta");
  m.httpEquiv = "Content-Security-Policy";
  m.content = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' https: http://127.0.0.1:* http://localhost:* blob: data:; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";
  document.head.appendChild(m);

  /* The Android shell reports itself through window.FinalCheck. There is no
     browser wrapper, service worker or install prompt left in the app. */
  window.FinalCheckWeb = function () {
    return !!(window.FinalCheck && window.FinalCheck.isNative && window.FinalCheck.isNative());
  };
})();
