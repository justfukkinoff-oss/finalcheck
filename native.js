/* Final✅️ native bridge.
   Android app: window.FinalCheckNative is injected by the app (Kotlin).
   Web version: every call returns null / false and the app keeps its browser behaviour. */
(function () {
  "use strict";
  var N = null;
  try { N = window.FinalCheckNative || null; } catch (e) { N = null; }

  function b64(u8) {
    var s = "", CH = 0x8000;
    for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    return btoa(s);
  }
  function unb64(s) {
    var b = atob(String(s || "").replace(/^data:[^,]+,/, "")), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }

  var seq = 0, waiting = {};
  window.__fcCb = function (id, ok, payload) {
    var w = waiting[id]; if (!w) return; delete waiting[id];
    if (ok) w.res(payload); else w.rej(new Error(payload || "The app could not finish that"));
  };
  function call(name, args) {
    return new Promise(function (res, rej) {
      var id = "c" + (++seq);
      waiting[id] = { res: res, rej: rej };
      try { N[name].apply(N, [].concat(args, [id])); }
      catch (e) { delete waiting[id]; rej(e); }
    });
  }

  var FC = {
    native: function () { return !!N; },
    version: function () { try { return N ? String(N.version()) : ""; } catch (e) { return ""; } },
    haptic: function (kind) { if (!N) return false; try { N.haptic(kind === "ok" ? "ok" : "light"); return true; } catch (e) { return false; } },
    openUrl: function (url, title) { if (!N) return false; try { N.openUrl(String(url), String(title || "")); return true; } catch (e) { return false; } },
    save: function (bytes, name, mime) {
      if (!N) return Promise.resolve(null);
      return call("saveFile", [String(name), b64(bytes), String(mime || "application/octet-stream")]);
    },
    share: function (bytes, name, mime) {
      if (!N) return Promise.resolve(null);
      return call("shareFile", [String(name), b64(bytes), String(mime || "application/octet-stream")]);
    },
    httpGet: function (url, headers) {
      if (!N) return Promise.resolve(null);
      return call("httpGet", [String(url), JSON.stringify(headers || {})]).then(function (out) {
        var o = JSON.parse(out);
        return { status: o.status, bytes: unb64(o.body), text: o.text || "" };
      });
    },
    onBack: function (fn) { window.__fcBack = fn; },
    exit: function () { if (!N) return; try { N.exitApp(); } catch (e) { } }
  };

  window.FC = FC;
})();
