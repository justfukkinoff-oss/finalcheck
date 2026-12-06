/* FinalCheck engine: on-device PDF checks, fixes and filing builder.
   Uses pdf.js (Apache-2.0) for reading/rendering and pdf-lib (MIT) for writing. Nothing leaves the device. */
(function (root) {
  "use strict";
  var L = function () { return root.PDFLib; };
  var J = function () { return root.pdfjsLib; };
  var SIZES = { letter: [612, 792], legal: [612, 1008], a4: [595, 842] };

  function copy(b) { return b instanceof Uint8Array ? b.slice() : new Uint8Array(b).slice(); }
  async function openJs(bytes) {
    var t = J().getDocument({ data: copy(bytes), isEvalSupported: false, verbosity: 0 });
    var d = await t.promise; d.__task = t; return d;
  }
  function close(d) { try { if (d && d.__task) d.__task.destroy(); else if (d && d.destroy) d.destroy(); } catch (e) { /* ignore */ } }
  async function openLib(bytes) {
    return L().PDFDocument.load(copy(bytes), { updateMetadata: false, ignoreEncryption: true });
  }
  function mk(w, h) { var c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
  async function render(page, scale) {
    var vp = page.getViewport({ scale: scale });
    var c = mk(vp.width, vp.height), ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: ctx, canvas: c, viewport: vp }).promise;
    return { canvas: c, ctx: ctx, vp: vp };
  }
  function darkShare(ctx, x, y, w, h) {
    x = Math.max(0, Math.floor(x)); y = Math.max(0, Math.floor(y));
    w = Math.min(ctx.canvas.width - x, Math.ceil(w)); h = Math.min(ctx.canvas.height - y, Math.ceil(h));
    if (w < 2 || h < 2) return 0;
    var d = ctx.getImageData(x, y, w, h).data, n = 0, dark = 0;
    for (var i = 0; i < d.length; i += 16) { n++; if (d[i] + d[i + 1] + d[i + 2] < 150) dark++; }
    return n ? dark / n : 0;
  }
  function inkShare(ctx) {
    var c = ctx.canvas, d = ctx.getImageData(0, 0, c.width, c.height).data, n = 0, ink = 0;
    for (var i = 0; i < d.length; i += 8) { n++; if (d[i] + d[i + 1] + d[i + 2] < 600) ink++; }
    return n ? ink / n : 0;
  }
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  function luhn(d) { var s = 0, alt = false; for (var i = d.length - 1; i >= 0; i--) { var n = +d[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } s += n; alt = !alt; } return s % 10 === 0; }
  function mask(v) { var d = v.replace(/[^0-9A-Za-z]/g, ""); return d.length <= 4 ? "****" : v.replace(/[0-9A-Za-z](?=(?:[^0-9A-Za-z]*[0-9A-Za-z]){4})/g, "*"); }

  /* Sensitive-data patterns. Each returns matches {start,end,show}. */
  var PAT = {
    ssn: { label: "Social Security number", re: /\b(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}\b|\b(?:SSN|social security(?: number| no\.?)?)\s*[:#]?\s*(\d{9})\b/gi },
    card: { label: "Credit or debit card number", re: /\b(?:\d[ -]?){13,19}\b/g, test: function (m) { var d = m.replace(/\D/g, ""); return d.length >= 13 && d.length <= 19 && luhn(d) && /^[3-6]/.test(d); } },
    acct: { label: "Financial account number", re: /\b(?:account|acct|routing|iban)\s*(?:no\.?|number|#)?\s*[:#]?\s*([0-9][0-9 -]{5,20}[0-9])/gi, group: 1 },
    dob: { label: "Full date of birth", re: /\b(?:DOB|D\.O\.B\.|date of birth|born(?: on)?|birth ?date)\s*[:,]?\s*((?:\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4})|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2},? \d{4}))/gi, group: 1 },
    dl: { label: "Driver's license number", re: /\b(?:driver'?s? licen[cs]e|DL|DLN|driver licen[cs]e)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{4,15})\b/gi, group: 1, test: function (m) { return /\d/.test(m); } },
    passport: { label: "Passport number", re: /\bpassport\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9]{6,9})\b/gi, group: 1, test: function (m) { return /\d/.test(m); } },
    anum: { label: "Alien registration (A-) number", re: /\bA[- #]?(?:\d{3}[- ]?\d{3}[- ]?\d{3}|\d{8})\b/g },
    tin: { label: "Taxpayer ID / EIN", re: /\b(?:EIN|TIN|ITIN|tax(?:payer)? id(?:entification)?(?: number| no\.?)?)\s*[:#]?\s*(\d{2}-?\d{7}|\d{3}-?\d{2}-?\d{4})\b/gi, group: 1 },
    minor: { label: "Minor's full name", re: /\b(?:minor(?: child)?|child|juvenile|son|daughter|student)\s*[:,]?\s+((?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+)\b/g, group: 1, test: function (m) { return !/^(The|This|That|Court|State|County)\b/.test(m); } },
    victim: { label: "Victim's name", re: /\b(?:victim|complainant)\s*[:,]?\s+((?:[A-Z][a-z]+ ){1,2}[A-Z][a-z]+)\b/g, group: 1 },
    medical: { label: "Medical or health information", re: /\b(?:diagnos(?:is|ed)|prescri(?:bed|ption)|medical record(?: number)?|MRN|HIV|psychiatric|mental health|treatment plan|ICD-?10)\b/gi },
    phone: { label: "Phone number of a party", re: /\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/g },
    iban: { label: "IBAN bank account", re: /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b/g, test: function (m) { return ibanOk(m); } },
    swift: { label: "SWIFT / BIC bank code", re: /\b(?:SWIFT|BIC)(?: code)?\s*[:#]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)\b/g, group: 1 },
    vat: { label: "EU VAT number", re: /\b(?:VAT|USt-?IdNr\.?|TVA|IVA|BTW|NIF)\s*(?:no\.?|number|#|ID)?\s*[:#]?\s*([A-Z]{2}\s?[0-9A-Z]{8,12})\b/g, group: 1 },
    nino: { label: "UK National Insurance number", re: /\b(?!BG|GB|NK|KN|TN|NT|ZZ)[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z] ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/g },
    pan: { label: "India PAN", re: /\b[A-Z]{3}[ABCFGHLJPT][A-Z]\d{4}[A-Z]\b/g },
    aadhaar: { label: "India Aadhaar number", re: /\b(?:Aadhaar|Aadhar|UIDAI|UID)(?: no\.?| number)?\s*[:#]?\s*([2-9]\d{3}[ -]?\d{4}[ -]?\d{4})\b/gi, group: 1 },
    sin: { label: "Canada Social Insurance Number", re: /\b(?:SIN|social insurance(?: number| no\.?)?)\s*[:#]?\s*(\d{3}[ -]?\d{3}[ -]?\d{3})\b/gi, group: 1, test: function (m) { return luhn(m.replace(/\D/g, "")); } },
    email: { label: "Personal email address", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
    intlphone: { label: "International phone number", re: /\+\d{1,3}[ .-]?\(?\d{1,4}\)?(?:[ .-]?\d{2,4}){2,4}\b/g },
    custom: { label: "Term on your redaction list", re: null }
  };
  function ibanOk(v) {
    var s = v.replace(/\s/g, ""); if (s.length < 15 || s.length > 34) return false;
    var r = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, function (c) { return String(c.charCodeAt(0) - 55); }), m = 0;
    for (var i = 0; i < r.length; i++) m = (m * 10 + +r[i]) % 97;
    return m === 1;
  }

  function esc(x) { return x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function findSensitive(text, types, custom) {
    var out = [];
    types.forEach(function (t) {
      var p = PAT[t]; if (!p) return;
      if (t === "custom") {
        (custom || []).filter(function (c) { return c && c.trim().length > 1; }).forEach(function (c) {
          var re = new RegExp(esc(c.trim()).replace(/\s+/g, "\\s+"), "gi"), m;
          while ((m = re.exec(text))) { out.push({ type: t, raw: m[0], start: m.index, end: m.index + m[0].length, show: "\u201C" + c.trim() + "\u201D" }); if (out.length > 200) break; }
        });
        return;
      }
      p.re.lastIndex = 0; var m;
      while ((m = p.re.exec(text))) {
        var val = p.group && m[p.group] ? m[p.group] : (m[1] && t === "ssn" ? m[1] : m[0]);
        if (p.test && !p.test(val)) continue;
        var start = m.index + m[0].lastIndexOf(val);
        out.push({ type: t, raw: val, start: start, end: start + val.length, show: t === "medical" || t === "minor" || t === "victim" || t === "email" ? val : mask(val) });
        if (out.length > 200) break;
      }
    });
    var kept = [];
    out.forEach(function (o) { if (!kept.some(function (k) { return o.type !== k.type && o.start < k.end && o.end > k.start; })) kept.push(o); });
    return kept;
  }

  /* Map character ranges of the page string back to boxes in viewport space. */
  function pageText(items) {
    var s = "", map = [];
    items.forEach(function (it, i) {
      if (!it.str) { if (it.hasEOL) s += "\n"; return; }
      map.push({ i: i, a: s.length, b: s.length + it.str.length });
      s += it.str + (it.hasEOL ? "\n" : " ");
    });
    return { text: s, map: map };
  }
  var mctx = null;
  function measure(str, fam) { if (!mctx) mctx = mk(4, 4).getContext("2d"); mctx.font = "100px " + (fam || "serif"); return mctx.measureText(str).width; }
  function boxesFor(items, map, start, end, vp, styles) {
    var out = [];
    map.forEach(function (m) {
      if (m.b <= start || m.a >= end) return;
      var it = items[m.i], len = it.str.length || 1;
      var a = Math.max(start, m.a) - m.a, b = Math.min(end, m.b) - m.a;
      var tx = J().Util.transform(vp.transform, it.transform);
      var fh = Math.hypot(tx[2], tx[3]) || 10, w = (it.width || 0) * vp.scale;
      var ang = Math.atan2(tx[1], tx[0]);
      if (Math.abs(ang) > 0.2) { out.push({ x: tx[4] - fh, y: tx[5] - (it.width || 0) * vp.scale - fh, w: fh * 2.2, h: w + fh * 2 }); return; }
      var fam = styles && it.fontName && styles[it.fontName] ? styles[it.fontName].fontFamily : "serif";
      var tot = measure(it.str, fam) || 1, x0 = w * (measure(it.str.slice(0, a), fam) / tot), x1 = w * (measure(it.str.slice(0, b), fam) / tot);
      var padc = w / len * 0.6;
      out.push({ x: tx[4] + x0 - padc, y: tx[5] - fh * 0.98, w: Math.max(4, x1 - x0) + padc * 2, h: fh * 1.3 });
    });
    return out;
  }
  var STOP = /\b(the|and|of|to|in|that|is|for|on|with|as|by|this|be|was|are|or|it|from|at|an|not|have|has|shall|court|plaintiff|defendant)\b/gi;

  /* Analyze one PDF. Returns per-page facts used by the checker. */
  async function analyze(bytes, opt, onProgress) {
    opt = opt || {};
    var res = { size: bytes.byteLength || bytes.length, pages: [], meta: {}, encrypted: false, error: "", attachments: 0, js: false, xmp: false };
    var doc;
    try { doc = await openJs(bytes); }
    catch (e) {
      if (e && (e.name === "PasswordException" || /password/i.test(e.message || ""))) { res.encrypted = true; res.error = "Password protected"; }
      else res.error = "This file could not be opened as a PDF.";
      return res;
    }
    try {
      var md = await doc.getMetadata();
      var info = (md && md.info) || {};
      ["Title", "Author", "Subject", "Keywords", "Creator", "Producer"].forEach(function (k) { if (info[k] && String(info[k]).trim()) res.meta[k] = String(info[k]).slice(0, 120); });
      res.xmp = !!(md && md.metadata);
      if (info.IsAcroFormPresent) res.acroform = true;
    } catch (e) { /* ignore */ }
    try { var att = await doc.getAttachments(); res.attachments = att ? Object.keys(att).length : 0; } catch (e) { /* ignore */ }
    try { var lib = await openLib(bytes); res.encrypted = res.encrypted || lib.isEncrypted; res.js = hasJS(lib); res.fonts = unembedded(lib); } catch (e) { if (/encrypt/i.test(e.message || "")) res.encrypted = true; }

    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      var base = page.getViewport({ scale: 1 });
      var tc = await page.getTextContent();
      var items = tc.items.filter(function (i) { return "str" in i; });
      var pt = pageText(items);
      var chars = pt.text.replace(/\s/g, "").length;
      var annots = [];
      try { annots = await page.getAnnotations(); } catch (e) { annots = []; }
      var r = await render(page, Math.min(1.25, 900 / Math.max(base.width, base.height)));
      var ink = inkShare(r.ctx);
      // text hidden under solid dark boxes (failed redaction)
      var covered = [];
      items.forEach(function (it) {
        if (!it.str || !it.str.trim() || it.str.trim().length < 2) return;
        var tx = J().Util.transform(r.vp.transform, it.transform);
        var fh = Math.hypot(tx[2], tx[3]); var w = (it.width || 0) * r.vp.scale;
        if (fh < 4 || w < 6 || Math.abs(Math.atan2(tx[1], tx[0])) > 0.2) return;
        var share = darkShare(r.ctx, tx[4] + 1, tx[5] - fh * 0.8, w - 2, fh * 0.75);
        if (share > 0.9) covered.push({ text: it.str.trim().slice(0, 40), box: { x: tx[4] - 2, y: tx[5] - fh, w: w + 4, h: fh * 1.3 } });
      });
      var sens = opt.types && opt.types.length ? findSensitive(pt.text, opt.types, opt.custom) : [];
      sens.forEach(function (s) { s.boxes = boxesFor(items, pt.map, s.start, s.end, r.vp, tc.styles); });
      var words = (pt.text.match(/[A-Za-zÀ-ɏ]{2,}/g) || []).length;
      var stop = (pt.text.match(STOP) || []).length;
      res.pages.push({
        n: p, w: Math.round(Math.abs(page.view[2] - page.view[0])), h: Math.round(Math.abs(page.view[3] - page.view[1])), rot: ((page.rotate || 0) % 360 + 360) % 360,
        chars: chars, ink: ink, blank: chars < 3 && ink < 0.0015, text: pt.text.slice(0, 20000),
        hash: chars > 150 ? hashStr(pt.text.replace(/\b\d{1,4}\b/g, "").replace(/\s+/g, " ")) : "",
        covered: covered, sens: sens, vpScale: r.vp.scale,
        foreign: words > 60 && stop / words < 0.04,
        comments: annots.filter(function (a) { return a.subtype && ["Link", "Widget", "Popup"].indexOf(a.subtype) < 0; }).length,
        fields: annots.filter(function (a) { return a.subtype === "Widget"; }).length
      });
      page.cleanup();
      if (onProgress) onProgress(p / doc.numPages);
    }
    close(doc);
    return res;
  }
  function unembedded(lib) {
    var N = L().PDFName, out = {}, seen = new Set();
    function fontOk(fd) { return fd && (fd.get(N.of("FontFile")) || fd.get(N.of("FontFile2")) || fd.get(N.of("FontFile3"))); }
    function look(dict) {
      if (!dict || !dict.keys) return;
      dict.keys().forEach(function (k) {
        var f = dict.lookup(k); if (!f || !f.get || seen.has(f)) return; seen.add(f);
        var sub = String(f.get(N.of("Subtype")) || ""), name = String(f.get(N.of("BaseFont")) || "").replace(/^\//, "").replace(/^[A-Z]{6}\+/, "");
        if (sub === "/Type3") return;
        var fd = f.lookup(N.of("FontDescriptor"));
        if (sub === "/Type0") { var df = f.lookup(N.of("DescendantFonts")); var d0 = df && df.lookup && df.lookup(0); fd = d0 && d0.lookup && d0.lookup(N.of("FontDescriptor")); }
        if (!fontOk(fd)) out[name || "Unnamed font"] = 1;
      });
    }
    try {
      lib.getPages().forEach(function (p) {
        var res = p.node.Resources && p.node.Resources(); if (!res) return;
        look(res.lookup(N.of("Font")));
        var xo = res.lookup(N.of("XObject"));
        if (xo && xo.keys) xo.keys().forEach(function (k) { var x = xo.lookup(k); var r2 = x && x.dict && x.dict.lookup && x.dict.lookup(N.of("Resources")); if (r2) look(r2.lookup(N.of("Font"))); });
      });
    } catch (e) { /* ignore */ }
    return Object.keys(out);
  }
  function hasJS(lib) {
    try {
      var N = L().PDFName, cat = lib.catalog;
      if (cat.get(N.of("OpenAction")) || cat.get(N.of("AA"))) {
        var oa = cat.lookup(N.of("OpenAction"));
        if (oa && oa.get && oa.get(N.of("JS"))) return true;
      }
      var names = cat.lookup(N.of("Names"));
      return !!(names && names.get && names.get(N.of("JavaScript")));
    } catch (e) { return false; }
  }

  /* Turn analysis results into issues using the active profile (rule pack + practice area + overrides). */
  function check(files, prof) {
    var issues = [], passed = [], seen = {};
    var lim = prof.maxMB || 0;
    function add(o) { issues.push(o); }
    var anySens = false, anyCovered = false, anyBlank = false, anySide = false, anySize = false, anyMeta = false, anyText = false;
    files.forEach(function (f) {
      var a = f.analysis; if (!a) return;
      var base = { file: f.id, fileName: f.label || f.name };
      if (a.kind === "docx" && !a.error) {
        a.pages.forEach(function (p) {
          var byType = {};
          p.sens.forEach(function (sx) { (byType[sx.type] = byType[sx.type] || []).push(sx); });
          Object.keys(byType).forEach(function (t) {
            anySens = true; var rule = prof.redactRule(t), list = byType[t];
            add(Object.assign({ sev: rule.must ? "must" : "should", code: "sens-" + t, type: t, title: PAT[t].label, detail: "Section " + p.n + " \u00b7 " + list.slice(0, 2).map(function (x) { return x.show; }).join(", ") + (list.length > 2 ? " +" + (list.length - 2) : "") + (rule.how ? " \u00b7 " + rule.how : ""), page: p.n, raws: list.map(function (x) { return x.raw; }), fix: t === "medical" ? "review" : "redactDocx", cite: rule.cite, docx: true }, base));
          });
        });
        docxIssues(f, a, prof, add, base);
        if (lim && a.size > lim * 1048576) { anySize = true; add(Object.assign({ sev: "should", code: "size", title: "Word file is large", detail: (a.size / 1048576).toFixed(1) + " MB", fix: "review" }, base)); }
        if (prof.contracts) contract(f, a, prof).forEach(function (x) { x.docx = true; add(Object.assign(x, base)); });
        if (a.revisions || a.comments || Object.keys(a.meta).length) anyMeta = true;
        return;
      }
      if (a.error) { add(Object.assign({ sev: "must", code: a.encrypted ? "encrypted" : "broken", title: a.encrypted ? "Password protected" : "Cannot open file", detail: a.encrypted ? "Courts usually reject protected PDFs. Save an unprotected copy first." : a.error, cite: prof.cite("format") }, base)); return; }
      if (a.encrypted) add(Object.assign({ sev: "must", code: "encrypted", title: "Security settings on file", detail: "Remove passwords and restrictions before filing.", fix: "scrub" }, base));
      if (lim && a.size > lim * 1048576) { anySize = true; add(Object.assign({ sev: "must", code: "size", title: "File too large", detail: (a.size / 1048576).toFixed(1) + " MB · limit " + lim + " MB", fix: "split", cite: prof.cite("size") }, base)); }
      var want = SIZES[prof.pageSize], both = prof.pageSize === "letterA4";
      var wrong = [], side = [], blank = [], scan = [];
      a.pages.forEach(function (p) {
        var vw = p.rot % 180 ? p.h : p.w, vh = p.rot % 180 ? p.w : p.h;
        if (both) {
          var fits = function (a, b) { return (a <= 612 + 8 && b <= 842 + 8); };
          if (vw > vh * 1.15 && fits(vh, vw)) side.push(p.n); else if (!fits(vw, vh)) wrong.push(p.n);
        } else if (want) {
          var ok = (Math.abs(vw - want[0]) < 8 && Math.abs(vh - want[1]) < 8);
          var land = (Math.abs(vh - want[0]) < 8 && Math.abs(vw - want[1]) < 8);
          if (land) side.push(p.n); else if (!ok) wrong.push(p.n);
        } else if (vw > vh * 1.15) side.push(p.n);
        if (p.blank) blank.push(p.n);
        if (!p.blank && p.chars < 25) scan.push(p.n);
        p.covered.forEach(function (c) { anyCovered = true; add(Object.assign({ sev: "must", code: "covered", title: "Text under a black box", detail: "Page " + p.n + " · hidden text still readable: “" + c.text.slice(0, 18) + "…”", page: p.n, boxes: [c.box], scale: p.vpScale, fix: "redact", cite: prof.cite("redact") }, base)); });
        var byType = {};
        p.sens.forEach(function (s) { (byType[s.type] = byType[s.type] || []).push(s); });
        Object.keys(byType).forEach(function (t) {
          anySens = true;
          var rule = prof.redactRule(t), list = byType[t];
          add(Object.assign({ sev: rule.must ? "must" : "should", code: "sens-" + t, type: t, title: PAT[t].label, detail: "Page " + p.n + " · " + list.slice(0, 2).map(function (s) { return s.show; }).join(", ") + (list.length > 2 ? " +" + (list.length - 2) : "") + (rule.how ? " · " + rule.how : ""), page: p.n, boxes: [].concat.apply([], list.map(function (s) { return s.boxes; })), scale: p.vpScale, fix: t === "medical" ? "review" : "redact", cite: rule.cite }, base));
        });
        if (p.foreign && prof.flagForeign) add(Object.assign({ sev: "should", code: "foreign", title: "May not be in English", detail: "Page " + p.n + " · a certified translation may be required", page: p.n, cite: prof.cite("translation") }, base));
        if (p.hash) { if (seen[p.hash]) add(Object.assign({ sev: "should", code: "dupe", title: "Duplicate page", detail: "Page " + p.n + " repeats " + seen[p.hash], page: p.n, fix: "removePage" }, base)); else seen[p.hash] = (f.label || f.name) + " p." + p.n; }
      });
      if (side.length) { anySide = true; add(Object.assign({ sev: "should", code: "sideways", title: "Sideways pages", detail: "Page" + plural(side) + " " + list(side), pages: side, page: side[0], fix: "rotate" }, base)); }
      if (wrong.length) add(Object.assign({ sev: prof.pageSizeStrict ? "must" : "should", code: "pagesize", title: both ? "Page larger than Letter or A4" : "Page size is not " + cap(prof.pageSize), detail: "Page" + plural(wrong) + " " + list(wrong), pages: wrong, page: wrong[0], fix: "resize", cite: prof.cite("pagesize") }, base));
      if (blank.length) { anyBlank = true; add(Object.assign({ sev: "should", code: "blank", title: "Blank page" + (blank.length > 1 ? "s" : ""), detail: "Page" + plural(blank) + " " + list(blank), pages: blank, page: blank[0], fix: "removeBlank" }, base)); }
      if (scan.length) { anyText = true; add(Object.assign({ sev: prof.requireText ? "must" : "should", code: "scan", title: "Not text-searchable", detail: scan.length + " scanned page" + (scan.length > 1 ? "s" : "") + " · run OCR before filing", pages: scan, page: scan[0], fix: "ocr", cite: prof.cite("searchable") }, base)); }
      var hid = [];
      if (Object.keys(a.meta).some(function (k) { return k !== "Producer" && k !== "Creator"; }) || a.xmp) hid.push("document properties" + (a.meta.Author ? " (author: " + a.meta.Author + ")" : ""));
      var cm = a.pages.reduce(function (s, p) { return s + p.comments; }, 0), fl = a.pages.reduce(function (s, p) { return s + p.fields; }, 0);
      if (cm) hid.push(cm + " comment" + (cm > 1 ? "s" : "") + " or markup");
      if (fl) hid.push(fl + " form field" + (fl > 1 ? "s" : ""));
      if (a.attachments) hid.push(a.attachments + " attached file" + (a.attachments > 1 ? "s" : ""));
      if (a.js) hid.push("embedded script");
      if (hid.length) { anyMeta = true; add(Object.assign({ sev: a.js || a.attachments ? "must" : "should", code: "hidden", title: "Hidden data", detail: hid.join(" · "), fix: "scrub", cite: prof.cite("format") }, base)); }
      if (prof.fonts && a.fonts && a.fonts.length) add(Object.assign({ sev: "must", code: "fonts", title: "Fonts not embedded", detail: a.fonts.slice(0, 3).join(", ") + (a.fonts.length > 3 ? " +" + (a.fonts.length - 3) : ""), fix: "flattenAll", cite: prof.cite("fonts") }, base));
      if (prof.contracts) contract(f, a, prof).forEach(function (x) { add(Object.assign(x, base)); });
      if (/[^A-Za-z0-9 ._()-]/.test(f.name) || f.name.length > 80) add(Object.assign({ sev: "should", code: "name", title: "File name may be rejected", detail: "Use letters, numbers, dashes and spaces", fix: "rename" }, base));
    });
    if (!anyCovered) passed.push("No text under black boxes");
    if (!anySens) passed.push("No sensitive numbers found");
    if (!anyBlank) passed.push("No blank pages");
    if (!anySide) passed.push("All pages upright");
    if (!anySize && lim) passed.push("Under " + lim + " MB limit");
    if (!anyMeta) passed.push("No hidden data");
    if (!anyText) passed.push("Text-searchable");
    passed.push("Opens without password");
    if (prof.contracts && !issues.some(function (i) { return i.code === "placeholder"; })) passed.push("No leftover placeholders");
    if (prof.contracts && !issues.some(function (i) { return i.code === "amount"; })) passed.push("Amounts match their words");
    if (prof.fonts && !issues.some(function (i) { return i.code === "fonts"; })) passed.push("All fonts embedded");
    return { issues: issues, passed: passed };
  }
  /* ---------- contract and deal checks ---------- */
  var ONES = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  var BIG = { thousand: 1e3, million: 1e6, billion: 1e9, trillion: 1e12 };
  function words2num(w) {
    var t = w.toLowerCase().replace(/-/g, " ").replace(/\band\b|\bu\.s\.|\bus\b|dollars?|euros?|pounds?|rupees?|no\/100|\b00\/100|cents?/g, " ").split(/[\s,]+/).filter(Boolean);
    var total = 0, cur = 0, any = false;
    for (var i = 0; i < t.length; i++) {
      var x = t[i];
      if (ONES[x] != null) { cur += ONES[x]; any = true; }
      else if (x === "hundred") { cur = (cur || 1) * 100; any = true; }
      else if (BIG[x]) { total += (cur || 1) * BIG[x]; cur = 0; any = true; }
      else if (/^\d+(\.\d+)?$/.test(x)) { cur += parseFloat(x); any = true; }
      else return null;
    }
    return any ? total + cur : null;
  }
  function contract(f, a, prof) {
    var out = [], all = a.pages.map(function (p) { return p.text; }).join("\n"), first = function (re) { for (var i = 0; i < a.pages.length; i++) { re.lastIndex = 0; if (re.test(a.pages[i].text)) return a.pages[i].n; } return null; };
    // leftover placeholders
    var ph = /\[(?!RESERVED|INTENTIONALLY|SIGNATURE PAGE)[A-Z][A-Z0-9 \-\/&'.]{2,40}\]|\[(?:\s*\u25CF\s*|\s*\u2022\s*|_+|\s*(?:NAME|DATE|AMOUNT|ADDRESS|COMPANY|PARTY|INSERT[^\]]{0,30}|TBD|TBC|XX+|\?+)\s*)\]|\bTBD\b|\bTBC\b|\[\s*\]|<<[^>]{1,30}>>|\{\{[^}]{1,30}\}\}|\bINSERT (?:NAME|DATE|AMOUNT)\b/g;
    var phs = all.match(ph) || [];
    if (phs.length) out.push({ sev: "must", code: "placeholder", title: "Unfinished placeholders", detail: phs.length + " found, e.g. " + phs.slice(0, 3).join("  "), page: first(ph), fix: "review" });
    // referenced exhibits / schedules that are not in the document
    var refRe = /\b(Exhibit|Schedule|Annex|Appendix|Attachment)\s+([A-Z]{1,2}|\d{1,2}(?:\.\d{1,2})?)\b/g, refs = {}, m;
    while ((m = refRe.exec(all))) refs[m[1] + " " + m[2]] = 1;
    var present = {};
    a.pages.forEach(function (p) { var head = p.text.slice(0, 160); var hr = /\b(EXHIBIT|SCHEDULE|ANNEX|APPENDIX|ATTACHMENT)\s+([A-Z]{1,2}|\d{1,2}(?:\.\d{1,2})?)\b/g, h; while ((h = hr.exec(head))) present[cap(h[1].toLowerCase()) + " " + h[2]] = 1; });
    (f.siblings || []).forEach(function (n) { var r = /\b(Exhibit|Schedule|Annex|Appendix|Attachment)\s+([A-Z]{1,2}|\d{1,2}(?:\.\d{1,2})?)\b/i.exec(n); if (r) present[cap(r[1].toLowerCase()) + " " + r[2].toUpperCase()] = 1; });
    var missing = Object.keys(refs).filter(function (k) { return !present[k]; });
    if (missing.length && Object.keys(refs).length) out.push({ sev: "should", code: "missingatt", title: "Referenced but not attached", detail: missing.slice(0, 5).join(", ") + (missing.length > 5 ? " +" + (missing.length - 5) : ""), fix: "review" });
    // section cross-references
    var defs = {}, dr = /(?:^|\n)\s*(?:Section\s+|\u00A7\s*)?(\d{1,2}(?:\.\d{1,2}){0,3})[.)]?\s+[A-Z(]/g;
    while ((m = dr.exec(all))) defs[m[1].replace(/\.$/, "")] = 1;
    if (Object.keys(defs).length >= 5) {
      var xr = /\b(?:Section|Sections|\u00A7)\s+(\d{1,2}(?:\.\d{1,2}){0,3})/g, bad = {};
      while ((m = xr.exec(all))) { var k = m[1].replace(/\.$/, ""); if (!defs[k] && !defs[k.split(".")[0]] ) bad[k] = 1; else if (!defs[k] && k.indexOf(".") > 0) bad[k] = 1; }
      var bl = Object.keys(bad);
      if (bl.length) out.push({ sev: "should", code: "xref", title: "Cross-reference to a missing section", detail: "Section " + bl.slice(0, 5).join(", ") + (bl.length > 5 ? " +" + (bl.length - 5) : ""), fix: "review" });
    }
    // signature blocks with no typed signer
    var sb = 0, sp = null;
    a.pages.forEach(function (p) { if (/\bBy:\s*_{3,}/.test(p.text) && /\bName:\s*(?:_{3,}|\n|$)/.test(p.text)) { sb++; sp = sp || p.n; } });
    if (sb) out.push({ sev: "should", code: "sigblock", title: "Signature block missing signer name", detail: sb + " page" + (sb > 1 ? "s" : "") + " with a blank Name line", page: sp, fix: "review" });
    // amounts in digits vs words
    var am = /([$\u20AC\u00A3\u20B9])\s?([\d,]+(?:\.\d{2})?)\s*\(([A-Za-z][A-Za-z ,\-\/]+?)(?:\s*(?:U\.S\.|US)?\s*(?:Dollars|Euros|Pounds|Rupees))?(?:\s*\([^)]*\))?\)/g, mm = [];
    while ((m = am.exec(all))) { var n = parseFloat(m[2].replace(/,/g, "")), w = words2num(m[3]); if (w != null && Math.abs(w - n) > 0.009 && Math.abs(w - Math.floor(n)) > 0.009) mm.push(m[1] + m[2] + " vs \u201C" + m[3].trim().slice(0, 40) + "\u201D"); }
    if (mm.length) out.push({ sev: "must", code: "amount", title: "Amount in numbers and words differ", detail: mm.slice(0, 2).join(" \u00B7 "), page: first(am), fix: "review" });
    // currencies
    if (prof.intl) {
      var cur = {};
      [["USD", /\$|\bUSD\b/], ["EUR", /\u20AC|\bEUR\b/], ["GBP", /\u00A3|\bGBP\b/], ["INR", /\u20B9|\bINR\b|\bRs\.?\s?\d/], ["JPY", /\u00A5|\bJPY\b/], ["CAD", /\bCAD\b|C\$/], ["AUD", /\bAUD\b|A\$/], ["SGD", /\bSGD\b|S\$/]].forEach(function (c) { if (c[1].test(all)) cur[c[0]] = 1; });
      var cl = Object.keys(cur); if (cl.length > 1 && !(cl.length === 2 && cur.USD && (cur.CAD || cur.AUD || cur.SGD) && false)) out.push({ sev: "should", code: "currency", title: "More than one currency", detail: cl.join(", ") + " \u00B7 confirm which governs", fix: "review" });
      var dd = /\b(0?[1-9]|1[0-2])[\/.](0?[1-9]|1[0-2])[\/.](\d{2}|\d{4})\b/g, amb = [];
      while ((m = dd.exec(all))) if (+m[1] !== +m[2]) amb.push(m[0]);
      if (amb.length) out.push({ sev: "should", code: "dates", title: "Dates that read differently abroad", detail: amb.slice(0, 3).join(", ") + " \u00B7 write the month in words", page: first(dd), fix: "review" });
    }
    return out;
  }
  function plural(a) { return a.length > 1 ? "s" : ""; }
  function list(a) { return a.length > 6 ? a.slice(0, 6).join(", ") + " +" + (a.length - 6) : a.join(", "); }
  function cap(s) { return s ? s[0].toUpperCase() + s.slice(1) : ""; }

  /* ---------- fixes (each returns new bytes; originals are kept by the app) ---------- */
  async function save(doc) { return doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false }); }
  async function removePages(bytes, nums) {
    var doc = await openLib(bytes);
    nums.slice().sort(function (a, b) { return b - a; }).forEach(function (n) { if (doc.getPageCount() > 1) doc.removePage(n - 1); });
    return save(doc);
  }
  async function rotatePages(bytes, nums, deg) {
    var doc = await openLib(bytes), D = L().degrees;
    nums.forEach(function (n) { var p = doc.getPage(n - 1); p.setRotation(D(((p.getRotation().angle || 0) + (deg || 90) + 360) % 360)); });
    return save(doc);
  }
  async function movePage(bytes, from, to) {
    var src = await openLib(bytes), out = await L().PDFDocument.create();
    var order = []; for (var i = 0; i < src.getPageCount(); i++) order.push(i);
    var x = order.splice(from - 1, 1)[0]; order.splice(to - 1, 0, x);
    (await out.copyPages(src, order)).forEach(function (p) { out.addPage(p); });
    return save(out);
  }
  async function scrub(bytes) {
    var doc = await openLib(bytes), N = L().PDFName;
    try { doc.getForm().flatten(); } catch (e) { /* no form */ }
    var cat = doc.catalog;
    ["Metadata", "OpenAction", "AA", "AcroForm", "PieceInfo", "StructTreeRoot", "MarkInfo"].forEach(function (k) { if (k !== "StructTreeRoot" && k !== "MarkInfo") cat.delete(N.of(k)); });
    var names = cat.lookup(N.of("Names"));
    if (names && names.delete) { names.delete(N.of("JavaScript")); names.delete(N.of("EmbeddedFiles")); }
    doc.getPages().forEach(function (pg) {
      var node = pg.node; node.delete(N.of("AA")); node.delete(N.of("PieceInfo")); node.delete(N.of("Metadata"));
      var an = node.lookup(N.of("Annots"));
      if (an && an.size) {
        var keep = [];
        for (var i = 0; i < an.size(); i++) {
          var ref = an.get(i), d = doc.context.lookup(ref);
          var st = d && d.get && d.get(N.of("Subtype"));
          if (st && String(st) === "/Link") { d.delete(N.of("A")) ; keep.push(ref); }
        }
        if (keep.length) node.set(N.of("Annots"), doc.context.obj(keep)); else node.delete(N.of("Annots"));
      }
    });
    var infoRef = doc.context.trailerInfo.Info;
    var info = infoRef && doc.context.lookup(infoRef);
    if (info && info.delete) ["Title", "Author", "Subject", "Keywords", "Creator", "Producer", "CreationDate", "ModDate", "Company", "SourceModified"].forEach(function (k) { info.delete(N.of(k)); });
    if (info && info.keys) info.keys().slice().forEach(function (k) { info.delete(k); });
    return save(doc);
  }
  /* True redaction: the page is redrawn as an image with black boxes burned in, so the hidden text is gone. */
  async function redactPage(bytes, pageNum, boxes, boxScale) {
    var js = await openJs(bytes), page = await js.getPage(pageNum);
    var scale = 2.2, r = await render(page, scale), k = scale / (boxScale || 1);
    var hits = (boxes || []).map(function (b) { return { x: b.x * k - 2, y: b.y * k - 2, w: b.w * k + 4, h: b.h * k + 4 }; });
    r.ctx.fillStyle = "#000";
    hits.forEach(function (b) { r.ctx.fillRect(b.x, b.y, b.w, b.h); });
    // keep the rest of the page searchable: invisible text for every word not under a redaction box
    var tc = await page.getTextContent(), keep = [];
    tc.items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var tx = J().Util.transform(r.vp.transform, it.transform), fh = Math.hypot(tx[2], tx[3]), w = (it.width || 0) * scale;
      if (Math.abs(Math.atan2(tx[1], tx[0])) > 0.2) return;
      var fam = tc.styles && tc.styles[it.fontName] ? tc.styles[it.fontName].fontFamily : "serif", tot = measure(it.str, fam) || 1;
      var top = tx[5] - fh, bot = tx[5];
      var rowHits = hits.filter(function (hb) { return top < hb.y + hb.h && bot > hb.y; });
      // keep only the characters outside every redaction box, in runs
      var run = "", runX = null, str = it.str;
      function flush() { if (run.trim()) keep.push({ s: safe(run), x: runX / scale, y: tx[5] / scale, size: fh / scale, w: (w * measure(run, fam) / tot) / scale }); run = ""; runX = null; }
      for (var c = 0; c < str.length; c++) {
        var cx0 = tx[4] + w * measure(str.slice(0, c), fam) / tot, cx1 = tx[4] + w * measure(str.slice(0, c + 1), fam) / tot;
        var hidden = rowHits.some(function (hb) { return cx1 > hb.x && cx0 < hb.x + hb.w; });
        if (hidden) flush(); else { if (runX == null) runX = cx0; run += str[c]; }
      }
      flush();
    });
    var jpg = await new Promise(function (res) { r.canvas.toBlob(function (b) { b.arrayBuffer().then(function (x) { res(new Uint8Array(x)); }); }, "image/jpeg", 0.88); });
    var wPt = r.vp.width / scale, hPt = r.vp.height / scale;
    close(js);
    var doc = await openLib(bytes), img = await doc.embedJpg(jpg), F = await doc.embedFont(L().StandardFonts.Helvetica);
    var np = doc.insertPage(pageNum - 1, [wPt, hPt]);
    np.drawImage(img, { x: 0, y: 0, width: wPt, height: hPt });
    keep.forEach(function (t) {
      if (!t.s || t.size < 2) return;
      var natural = F.widthOfTextAtSize(t.s, t.size) || 1;
      try { np.drawText(t.s, { x: t.x, y: hPt - t.y, size: t.size * Math.min(1.4, Math.max(0.6, t.w / natural)), font: F, opacity: 0 }); } catch (e) { /* skip glyphs Helvetica lacks */ }
    });
    doc.removePage(pageNum);
    return save(doc);
  }
  async function flattenAll(bytes) {
    var n = await pageCount(bytes), b = bytes;
    for (var i = 1; i <= n; i++) b = await redactPage(b, i, [], 1);
    return b;
  }
  /* Scale pages onto the court's page size, keeping proportions. */
  async function resize(bytes, nums, sizeName) {
    var S = SIZES[sizeName === "letterA4" ? "letter" : sizeName] || SIZES.letter;
    var src = await openLib(bytes), out = await L().PDFDocument.create();
    var all = src.getPages();
    for (var i = 0; i < all.length; i++) {
      if (nums.indexOf(i + 1) < 0) { var cp = (await out.copyPages(src, [i]))[0]; out.addPage(cp); continue; }
      var emb = await out.embedPage(all[i]), rot = (all[i].getRotation().angle || 0) % 360;
      var w = emb.width, h = emb.height, vw = rot % 180 ? h : w, vh = rot % 180 ? w : h;
      var s = Math.min(S[0] / vw, S[1] / vh), pg = out.addPage([S[0], S[1]]);
      var dw = vw * s, dh = vh * s, x0 = (S[0] - dw) / 2, y0 = (S[1] - dh) / 2;
      var D = L().degrees;
      if (rot === 90) pg.drawPage(emb, { x: x0, y: y0 + dh, xScale: s, yScale: s, rotate: D(-90) });
      else if (rot === 180) pg.drawPage(emb, { x: x0 + dw, y: y0 + dh, xScale: s, yScale: s, rotate: D(180) });
      else if (rot === 270) pg.drawPage(emb, { x: x0 + dw, y: y0, xScale: s, yScale: s, rotate: D(90) });
      else pg.drawPage(emb, { x: x0, y: y0, xScale: s, yScale: s });
    }
    return save(out);
  }
  /* Split into parts under the size limit. Returns array of byte arrays. */
  async function split(bytes, maxMB) {
    var limit = maxMB * 1048576 * 0.97, src = await openLib(bytes), n = src.getPageCount(), parts = [], i = 0;
    while (i < n) {
      var lo = 1, hi = n - i, best = 1, bestBytes = null;
      while (lo <= hi) {
        var mid = Math.floor((lo + hi) / 2), d = await L().PDFDocument.create();
        var idx = []; for (var j = 0; j < mid; j++) idx.push(i + j);
        (await d.copyPages(src, idx)).forEach(function (p) { d.addPage(p); });
        var b = await save(d);
        if (b.length <= limit || mid === 1) { best = mid; bestBytes = b; lo = mid + 1; } else hi = mid - 1;
      }
      parts.push(bestBytes); i += best;
    }
    return parts;
  }

  /* ---------- stamping helpers that respect page rotation ---------- */
  function stamper(page) {
    var rot = ((page.getRotation().angle || 0) % 360 + 360) % 360, mb = page.getMediaBox();
    var W = rot % 180 ? mb.height : mb.width, H = rot % 180 ? mb.width : mb.height;
    function toPdf(X, Y) {
      if (rot === 90) return { x: mb.x + mb.width - Y, y: mb.y + X };
      if (rot === 180) return { x: mb.x + mb.width - X, y: mb.y + mb.height - Y };
      if (rot === 270) return { x: mb.x + Y, y: mb.y + mb.height - X };
      return { x: mb.x + X, y: mb.y + Y };
    }
    var D = L().degrees(rot);
    return {
      W: W, H: H,
      text: function (t, X, Y, o) { var p = toPdf(X, Y); page.drawText(t, Object.assign({ x: p.x, y: p.y, rotate: D }, o)); },
      rect: function (X, Y, w, h, o) { var p = toPdf(X, Y); page.drawRectangle(Object.assign({ x: p.x, y: p.y, width: w, height: h, rotate: D }, o)); }
    };
  }
  function label(style, i) {
    if (style === "1") return String(i + 1);
    if (style === "I") { var r = "", n = i + 1, t = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]; t.forEach(function (x) { while (n >= x[0]) { r += x[1]; n -= x[0]; } }); return r; }
    var s = "", k = i; do { s = String.fromCharCode(65 + (k % 26)) + s; k = Math.floor(k / 26) - 1; } while (k >= 0); return s;
  }
  function bates(prefix, n, digits) { var s = String(n); while (s.length < digits) s = "0" + s; return prefix + s; }
  function safe(t) { return String(t || "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x20-\x7E\xA0-\xFF]/g, ""); }
  function wrap(font, text, size, maxW) {
    var words = safe(text).split(/\s+/), lines = [], cur = "";
    words.forEach(function (w) { var t = cur ? cur + " " + w : w; if (font.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t; });
    if (cur) lines.push(cur); return lines;
  }

  async function stampBates(doc, o) {
    var F = await doc.embedFont(L().StandardFonts.HelveticaBold), rgb = L().rgb, n = o.start;
    doc.getPages().forEach(function (page) {
      var s = stamper(page), t = bates(o.prefix, n++, o.digits), size = o.size || 9, tw = F.widthOfTextAtSize(t, size), m = 18;
      var X = o.pos === "left" ? m : o.pos === "center" ? (s.W - tw) / 2 : s.W - m - tw;
      s.rect(X - 4, m - 4, tw + 8, size + 7, { color: rgb(1, 1, 1), opacity: 0.92 });
      s.text(t, X, m, { size: size, font: F, color: rgb(0, 0, 0) });
    });
    return n;
  }

  /* Build the full filing: lead documents, index, exhibits with cover sheets/labels, Bates, bookmarks, scrub. */
  async function build(files, o, onStep) {
    var P = L(), out = await P.PDFDocument.create(), rgb = P.rgb;
    var F = await out.embedFont(P.StandardFonts.Helvetica), FB = await out.embedFont(P.StandardFonts.HelveticaBold);
    var marks = [], exhibits = [], step = function (m) { if (onStep) onStep(m); };
    var leads = files.filter(function (f) { return f.role === "main"; }), exs = files.filter(function (f) { return f.role !== "main"; });
    for (var i = 0; i < leads.length; i++) {
      step("Adding " + leads[i].name);
      var src = await openLib(leads[i].bytes), start = out.getPageCount();
      (await out.copyPages(src, src.getPageIndices())).forEach(function (p) { out.addPage(p); });
      marks.push({ title: leads[i].label || leads[i].name, page: start });
    }
    var indexAt = -1;
    if (o.index && exs.length) { indexAt = out.getPageCount(); out.addPage([612, 792]); marks.push({ title: "Index of exhibits", page: indexAt }); }
    for (var e = 0; e < exs.length; e++) {
      var f = exs[e], lab = (o.word || "Exhibit") + " " + label(o.style, e);
      step("Adding " + lab);
      var first = out.getPageCount();
      if (o.covers) {
        var cv = out.addPage([612, 792]), big = 46, tw = FB.widthOfTextAtSize(lab.toUpperCase(), big);
        cv.drawText(lab.toUpperCase(), { x: (612 - tw) / 2, y: 430, size: big, font: FB, color: rgb(0, 0, 0) });
        if (f.desc) wrap(F, f.desc, 15, 440).slice(0, 4).forEach(function (ln, k) { var w = F.widthOfTextAtSize(ln, 15); cv.drawText(ln, { x: (612 - w) / 2, y: 385 - k * 21, size: 15, font: F, color: rgb(0.2, 0.2, 0.2) }); });
      }
      var s2 = await openLib(f.bytes), firstDocPage = out.getPageCount();
      (await out.copyPages(s2, s2.getPageIndices())).forEach(function (p) { out.addPage(p); });
      if (o.stamp) {
        var st = stamper(out.getPage(firstDocPage)), tl = lab.toUpperCase(), lw = FB.widthOfTextAtSize(tl, 11);
        st.rect(st.W - lw - 34, st.H - 40, lw + 16, 22, { color: rgb(1, 1, 1), borderColor: rgb(0, 0, 0), borderWidth: 1.2 });
        st.text(tl, st.W - lw - 26, st.H - 33, { size: 11, font: FB, color: rgb(0, 0, 0) });
      }
      exhibits.push({ label: lab, desc: f.desc || f.label || f.name, first: first, last: out.getPageCount() - 1 });
      marks.push({ title: lab + (f.desc ? " - " + f.desc : ""), page: first });
    }
    var bStart = o.bates && o.bates.on ? o.bates.start : null;
    if (indexAt >= 0) {
      step("Writing index");
      var ip = out.getPage(indexAt), y = 700;
      ip.drawText(safe(o.title || "Index of exhibits"), { x: 72, y: 730, size: 18, font: FB });
      ip.drawText(o.bates && o.bates.on ? "Bates range" : "Pages", { x: 430, y: y, size: 10, font: FB });
      ip.drawText("Exhibit", { x: 72, y: y, size: 10, font: FB }); ip.drawText("Description", { x: 160, y: y, size: 10, font: FB });
      ip.drawLine({ start: { x: 72, y: y - 6 }, end: { x: 540, y: y - 6 }, thickness: 0.8 });
      y -= 26;
      exhibits.forEach(function (x) {
        var rng = bStart != null ? bates(o.bates.prefix, bStart + x.first, o.bates.digits) + " - " + bates(o.bates.prefix, bStart + x.last, o.bates.digits) : (x.first + 1) + " - " + (x.last + 1);
        var lines = wrap(F, x.desc, 10, 255).slice(0, 3);
        ip.drawText(safe(x.label), { x: 72, y: y, size: 10, font: FB });
        lines.forEach(function (ln, k) { ip.drawText(ln, { x: 160, y: y - k * 13, size: 10, font: F }); });
        ip.drawText(rng, { x: 430, y: y, size: 9, font: F });
        y -= Math.max(1, lines.length) * 13 + 12;
      });
    }
    if (bStart != null) { step("Bates numbering"); await stampBates(out, o.bates); }
    if (o.bookmarks) addOutline(out, marks);
    out.setTitle(safe(o.title || "Filing")); out.setProducer("FinalCheck"); out.setCreator("FinalCheck");
    var bytes = await save(out);
    if (o.scrub) { step("Removing hidden data"); bytes = await scrub(bytes); if (o.bookmarks) { var d2 = await openLib(bytes); addOutline(d2, marks); bytes = await save(d2); } }
    return { bytes: bytes, pages: out.getPageCount(), exhibits: exhibits, batesEnd: bStart != null ? bStart + out.getPageCount() - 1 : null };
  }
  function addOutline(doc, marks) {
    if (!marks.length) return;
    var P = L(), N = P.PDFName, ctx = doc.context, root = ctx.nextRef(), refs = marks.map(function () { return ctx.nextRef(); });
    marks.forEach(function (m, i) {
      var d = { Title: P.PDFHexString.fromText(safe(m.title).slice(0, 120)), Parent: root, Dest: ctx.obj([doc.getPage(Math.min(m.page, doc.getPageCount() - 1)).ref, N.of("Fit")]) };
      if (i > 0) d.Prev = refs[i - 1]; if (i < refs.length - 1) d.Next = refs[i + 1];
      ctx.assign(refs[i], ctx.obj(d));
    });
    ctx.assign(root, ctx.obj({ Type: "Outlines", First: refs[0], Last: refs[refs.length - 1], Count: refs.length }));
    doc.catalog.set(N.of("Outlines"), root); doc.catalog.set(N.of("PageMode"), N.of("UseOutlines"));
  }

  /* One- or two-page check report. */
  async function report(r) {
    var P = L(), d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.Helvetica), FB = await d.embedFont(P.StandardFonts.HelveticaBold), rgb = P.rgb;
    var pg = d.addPage([612, 792]), y = 742;
    function line(t, o) { o = o || {}; var sz = o.size || 10, f = o.bold ? FB : F; wrap(f, t, sz, o.w || 468).forEach(function (ln) { if (y < 70) { pg = d.addPage([612, 792]); y = 742; } pg.drawText(ln, { x: o.x || 72, y: y, size: sz, font: f, color: o.color || rgb(0.1, 0.1, 0.12) }); y -= sz + 5; }); }
    pg.drawRectangle({ x: 0, y: 762, width: 612, height: 30, color: rgb(0.07, 0.08, 0.1) });
    pg.drawText("FinalCheck check report", { x: 72, y: 772, size: 12, font: FB, color: rgb(0.3, 0.94, 0.6) });
    line(r.title, { size: 18, bold: true }); y -= 4;
    line("Checked " + r.when + (r.by ? " by " + r.by : "") + " · " + r.pack + " · " + r.area, { color: rgb(0.35, 0.37, 0.42) });
    line("Files: " + r.files.join(", "), { color: rgb(0.35, 0.37, 0.42) }); y -= 8;
    line("Summary: " + r.must + " must fix, " + r.should + " should fix, " + r.passed.length + " checks passed.", { bold: true, size: 11 }); y -= 6;
    if (r.issues.length) { line("Open issues", { bold: true, size: 12 }); r.issues.forEach(function (i) { line((i.sev === "must" ? "[MUST] " : "[SHOULD] ") + i.title + " - " + i.fileName + " - " + i.detail + (i.cite ? " (" + i.cite.text + ")" : ""), { x: 82, w: 458 }); }); y -= 6; }
    line("Passed", { bold: true, size: 12 }); r.passed.forEach(function (p) { line("+ " + p, { x: 82 }); }); y -= 6;
    if (r.log.length) { line("Changes made in FinalCheck", { bold: true, size: 12 }); r.log.slice(-40).forEach(function (l) { line(l, { x: 82, w: 458 }); }); y -= 6; }
    line("Rule pack: " + r.pack + (r.verified ? ", sources last reviewed " + r.verified : "") + ". FinalCheck flags common filing problems. It is not legal advice and does not guarantee acceptance. Always confirm the current rules of your court and any judge-specific orders.", { size: 8.5, color: rgb(0.4, 0.42, 0.46) });
    d.setTitle("FinalCheck check report"); d.setProducer("FinalCheck");
    return save(d);
  }

  /* Page image for thumbnails and the viewer. */
  async function pageImage(bytes, n, maxPx) {
    var js = await openJs(bytes), page = await js.getPage(n), base = page.getViewport({ scale: 1 });
    var r = await render(page, (maxPx || 300) / Math.max(base.width, base.height));
    var url = r.canvas.toDataURL("image/jpeg", 0.82), out = { url: url, w: r.canvas.width, h: r.canvas.height, scale: r.vp.scale, count: js.numPages };
    close(js); return out;
  }
  async function pageCount(bytes) { try { var d = await openLib(bytes); return d.getPageCount(); } catch (e) { return 0; } }

  /* ===================== Plain text, Markdown, CSV ===================== */
  /* These formats are laid out as letter pages here, so the same checks, exhibit
     labels, Bates numbers and filing build apply to every kind of upload. */
  function textOfBytes(bytes) {
    var t = "";
    try { t = new TextDecoder("utf-8").decode(copy(bytes)); } catch (e) { t = ""; }
    if (/\uFFFD/.test(t.slice(0, 3000))) { try { t = new TextDecoder("windows-1252").decode(copy(bytes)); } catch (e2) { /* keep utf-8 */ } }
    return t.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\u0000/g, "");
  }
  function mdStrip(t) {
    return t.split("\n").map(function (ln) {
      return ln.replace(/^#{1,6}\s*/, "").replace(/^\s*[-*+]\s+/, "- ").replace(/^\s*>\s?/, "")
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
        .replace(/\*\*([^*]+)\*\*/g, "$1").replace(/(^|[^*])\*([^*]+)\*/g, "$1$2").replace(/`([^`]+)`/g, "$1")
        .replace(/^\s*\|/, "").replace(/\|\s*$/, "").replace(/\s*\|\s*/g, "  |  ")
        .replace(/<\/?[a-zA-Z][^>]*>/g, "");
    }).join("\n");
  }
  function csvRows(t, delim) {
    var rows = [], row = [], cell = "", q = false, i;
    for (i = 0; i < t.length; i++) {
      var c = t[i];
      if (q) { if (c === "\"" && t[i + 1] === "\"") { cell += "\""; i++; } else if (c === "\"") q = false; else cell += c; }
      else if (c === "\"") q = true;
      else if (c === delim) { row.push(cell); cell = ""; }
      else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
      else cell += c;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return String(x).trim(); }); }).slice(0, 1200);
  }
  /* Break a very long token (a URL, an unspaced line) so it cannot run past the margin. */
  function wrapHard(font, text, size, maxW) {
    var out = [];
    wrap(font, text, size, maxW).forEach(function (ln) {
      while (font.widthOfTextAtSize(ln, size) > maxW && ln.length > 1) {
        var cut = ln.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(ln.slice(0, cut), size) > maxW) cut--;
        out.push(ln.slice(0, cut)); ln = ln.slice(cut);
      }
      out.push(ln);
    });
    return out;
  }
  async function textToPdf(bytes, name, title) {
    var P = L(), d = await P.PDFDocument.create();
    var F = await d.embedFont(P.StandardFonts.TimesRoman), FB = await d.embedFont(P.StandardFonts.TimesRomanBold);
    var W = 612, M = 72, CW = W - M * 2, pg = null, y = 0, n = 0;
    var isCsv = /\.(csv|tsv)$/i.test(name || ""), isMd = /\.(md|markdown)$/i.test(name || "");
    var delim = /\.tsv$/i.test(name || "") ? "\t" : ",";
    function newPage() { pg = d.addPage([W, 792]); y = 792 - M; n++; }
    function space(h) { if (y - h < M + 12) newPage(); }
    function put(t, size, font, gap) {
      var lines = wrapHard(font, t, size, CW);
      lines.forEach(function (ln, i) {
        space(size + 4);
        pg.drawText(safe(ln), { x: M, y: y - size, size: size, font: font });
        y -= size + (gap == null ? 4 : gap);
      });
      if (!lines.length) y -= size + 4;
    }
    function para(t) { put(t, 12, F, 6); y -= 6; }
    newPage();
    var head = safe(title || name || "Document");
    if (head) { put(head, 13, FB, 8); y -= 6; }
    if (isCsv) {
      var rows = csvRows(textOfBytes(bytes), delim);
      if (!rows.length) para("This file had no rows.");
      var cols = Math.max.apply(null, rows.map(function (r) { return r.length; })) || 1;
      var cw = CW / cols, size = cols > 6 ? 8 : cols > 4 ? 9 : 10;
      rows.forEach(function (r, ri) {
        var cellLines = [], tallest = 1;
        for (var c = 0; c < cols; c++) { var ls = wrapHard(ri === 0 ? FB : F, String(r[c] == null ? "" : r[c]), size, cw - 8); cellLines.push(ls); tallest = Math.max(tallest, ls.length); }
        var rowH = tallest * (size + 3) + 4;
        if (y - rowH < M) { newPage(); }
        for (var c2 = 0; c2 < cols; c2++) {
          cellLines[c2].forEach(function (ln, li) { pg.drawText(safe(ln), { x: M + c2 * cw + 2, y: y - size - li * (size + 3), size: size, font: ri === 0 ? FB : F }); });
        }
        y -= rowH;
        if (ri === 0) { pg.drawLine({ start: { x: M, y: y + 3 }, end: { x: W - M, y: y + 3 }, thickness: 0.7, color: P.rgb(0.2, 0.2, 0.2) }); }
      });
    } else {
      var text = isMd ? mdStrip(textOfBytes(bytes)) : textOfBytes(bytes);
      text.split("\n").forEach(function (ln) {
        if (!ln.trim()) { space(10); y -= 10; return; }
        var hm = isMd ? /^\s{0,3}(#{1,6})\s+(.*)$/.exec(ln) : null;
        if (hm) { var lvl = hm[1].length, sz = lvl === 1 ? 16 : lvl === 2 ? 14 : 12.5; y -= 4; put(hm[2], sz, FB, 6); y -= 4; return; }
        var bullet = /^\s*[-*+]\s+/.test(ln);
        if (bullet) { var ind = /^\s+/.test(ln); put((ind ? "    " : "") + "- " + ln.replace(/^\s*[-*+]\s+/, ""), 12, F, 5); return; }
        put(ln, 12, F, 4);
      });
    }
    for (var i = 0; i < d.getPageCount(); i++) {
      var p2 = d.getPage(i);
      p2.drawText(String(i + 1), { x: W / 2 - 4, y: 40, size: 9, font: F });
    }
    /* No Title on converted text files: a Title property shows up as hidden data in the check. */
    d.setProducer("FinalCheck"); d.setCreator("FinalCheck");
    return save(d);
  }
  function textKind(name) { return /\.(txt|text|md|markdown|csv|tsv|log)$/i.test(name || ""); }

  /* ===================== Word (.docx) ===================== */
  var W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  function isDocx(b) { return b && b[0] === 0x50 && b[1] === 0x4B; }
  async function zipOf(bytes) { return root.JSZip.loadAsync(copy(bytes)); }
  function xml(t) { return new DOMParser().parseFromString(t, "application/xml"); }
  function paraText(p) {
    var out = "";
    var walk = function (n) {
      for (var c = n.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var ln = c.localName;
        if (ln === "del" || ln === "moveFrom" || ln === "delText") continue;
        if (ln === "t") out += c.textContent;
        else if (ln === "tab") out += "\t";
        else if (ln === "br" || ln === "cr") out += "\n";
        else if (ln === "r" && isHidden(c)) continue;
        else walk(c);
      }
    };
    walk(p); return out;
  }
  function isHidden(r) { var rp = r.getElementsByTagNameNS(W, "rPr")[0]; return !!(rp && rp.getElementsByTagNameNS(W, "vanish").length && rp.parentNode === r); }
  async function docxParts(z) { return Object.keys(z.files).filter(function (n) { return /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/.test(n); }); }
  async function analyzeDocx(bytes, opt, onP) {
    opt = opt || {};
    var res = { kind: "docx", size: bytes.byteLength || bytes.length, pages: [], meta: {}, paras: [], comments: 0, revisions: 0, hidden: 0, error: "" };
    var z; try { z = await zipOf(bytes); } catch (e) { res.error = "This Word file could not be opened."; return res; }
    var docF = z.file("word/document.xml"); if (!docF) { res.error = "This file is not a Word document."; return res; }
    var parts = await docxParts(z); parts.sort(function (a, b) { return a === "word/document.xml" ? -1 : b === "word/document.xml" ? 1 : 0; });
    for (var i = 0; i < parts.length; i++) {
      var d = xml(await z.file(parts[i]).async("string"));
      res.revisions += d.getElementsByTagNameNS(W, "ins").length + d.getElementsByTagNameNS(W, "del").length + d.getElementsByTagNameNS(W, "moveFrom").length;
      [].forEach.call(d.getElementsByTagNameNS(W, "r"), function (r) { if (isHidden(r) && r.textContent.trim()) res.hidden++; });
      [].forEach.call(d.getElementsByTagNameNS(W, "p"), function (p) { var t = paraText(p); if (parts[i] === "word/document.xml") res.paras.push(t); else if (t.trim()) res.paras.push(t); });
    }
    var cm = z.file("word/comments.xml"); if (cm) res.comments = xml(await cm.async("string")).getElementsByTagNameNS(W, "comment").length;
    var core = z.file("docProps/core.xml");
    if (core) { var c = xml(await core.async("string")); [["creator", "Author"], ["lastModifiedBy", "Last edited by"], ["title", "Title"], ["subject", "Subject"], ["keywords", "Keywords"], ["description", "Comments"]].forEach(function (k) { var el = c.getElementsByTagNameNS("*", k[0])[0]; if (el && el.textContent.trim()) res.meta[k[1]] = el.textContent.trim().slice(0, 80); }); }
    var app = z.file("docProps/app.xml");
    if (app) { var a2 = xml(await app.async("string")); ["Company", "Manager"].forEach(function (k) { var el = a2.getElementsByTagName(k)[0]; if (el && el.textContent.trim()) res.meta[k] = el.textContent.trim().slice(0, 80); }); }
    // split paragraphs into readable "sections" so findings point somewhere useful
    var buf = [], len = 0, n = 0;
    function push() { if (!buf.length) return; n++; var text = buf.join("\n"); var sens = opt.types && opt.types.length ? findSensitive(text, opt.types, opt.custom) : []; res.pages.push({ n: n, text: text.slice(0, 40000), chars: text.replace(/\s/g, "").length, blank: false, ink: 1, covered: [], sens: sens, hash: "", w: 612, h: 792, rot: 0, comments: 0, fields: 0, foreign: false }); buf = []; len = 0; }
    res.paras.forEach(function (p) { buf.push(p); len += p.length; if (len > 3500) push(); });
    push();
    if (!res.pages.length) res.pages.push({ n: 1, text: "", chars: 0, blank: true, ink: 0, covered: [], sens: [], hash: "", w: 612, h: 792, rot: 0, comments: 0, fields: 0 });
    if (onP) onP(1);
    return res;
  }
  function docxIssues(f, a, prof, add, base) {
    var hid = [];
    if (a.revisions) hid.push(a.revisions + " tracked change" + (a.revisions > 1 ? "s" : ""));
    if (a.comments) hid.push(a.comments + " comment" + (a.comments > 1 ? "s" : ""));
    if (a.hidden) hid.push(a.hidden + " hidden text run" + (a.hidden > 1 ? "s" : ""));
    var who = a.meta.Author || a.meta["Last edited by"];
    if (Object.keys(a.meta).length) hid.push("document properties" + (who ? " (" + who + ")" : ""));
    if (hid.length) add(Object.assign({ sev: a.revisions || a.comments || a.hidden ? "must" : "should", code: "docxhidden", title: "Hidden Word data", detail: hid.join(" · "), fix: "cleanDocx" }, base));
  }
  function stripDoc(d) {
    var rm = function (ln) { [].slice.call(d.getElementsByTagNameNS(W, ln)).forEach(function (e) { e.parentNode && e.parentNode.removeChild(e); }); };
    var unwrap = function (ln) { [].slice.call(d.getElementsByTagNameNS(W, ln)).forEach(function (e) { var p = e.parentNode; if (!p) return; while (e.firstChild) p.insertBefore(e.firstChild, e); p.removeChild(e); }); };
    ["del", "moveFrom", "rPrChange", "pPrChange", "sectPrChange", "tblPrChange", "trPrChange", "tcPrChange", "numberingChange", "commentRangeStart", "commentRangeEnd", "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd"].forEach(rm);
    ["ins", "moveTo"].forEach(unwrap);
    [].slice.call(d.getElementsByTagNameNS(W, "commentReference")).forEach(function (e) { var r = e.parentNode; if (r && r.parentNode) r.parentNode.removeChild(r); });
    [].slice.call(d.getElementsByTagNameNS(W, "r")).forEach(function (r) { if (isHidden(r) && r.parentNode) r.parentNode.removeChild(r); });
  }
  async function cleanDocx(bytes) {
    var z = await zipOf(bytes), ser = new XMLSerializer();
    var parts = await docxParts(z);
    for (var i = 0; i < parts.length; i++) { var d = xml(await z.file(parts[i]).async("string")); stripDoc(d); z.file(parts[i], ser.serializeToString(d)); }
    ["word/comments.xml", "word/commentsExtended.xml", "word/commentsIds.xml", "word/commentsExtensible.xml", "word/people.xml"].forEach(function (p) {
      if (!z.file(p)) return;
      if (p === "word/comments.xml") z.file(p, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments xmlns:w="' + W + '"/>');
      else if (p === "word/people.xml") z.file(p, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:people xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"/>');
    });
    var core = z.file("docProps/core.xml");
    if (core) { var c = xml(await core.async("string")); ["creator", "lastModifiedBy", "keywords", "description", "subject", "title", "category"].forEach(function (k) { [].forEach.call(c.getElementsByTagNameNS("*", k), function (el) { el.textContent = ""; }); }); z.file("docProps/core.xml", ser.serializeToString(c)); }
    var app = z.file("docProps/app.xml");
    if (app) { var a2 = xml(await app.async("string")); ["Company", "Manager"].forEach(function (k) { [].forEach.call(a2.getElementsByTagName(k), function (el) { el.textContent = ""; }); }); z.file("docProps/app.xml", ser.serializeToString(a2)); }
    var sett = z.file("word/settings.xml");
    if (sett) { var st = xml(await sett.async("string")); [].slice.call(st.getElementsByTagNameNS(W, "trackRevisions")).forEach(function (e) { e.parentNode.removeChild(e); }); z.file("word/settings.xml", ser.serializeToString(st)); }
    return new Uint8Array(await z.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
  }
  /* Redact in Word: each matched value is replaced with X characters (same length), as many court rules describe. */
  async function redactDocx(bytes, raws) {
    raws = (raws || []).filter(function (r) { return r && r.length > 1; }).sort(function (a, b) { return b.length - a.length; });
    var z = await zipOf(bytes), ser = new XMLSerializer(), parts = await docxParts(z), missed = 0;
    for (var i = 0; i < parts.length; i++) {
      var d = xml(await z.file(parts[i]).async("string")), changed = false;
      [].forEach.call(d.getElementsByTagNameNS(W, "p"), function (p) {
        var ts = [].slice.call(p.getElementsByTagNameNS(W, "t")); if (!ts.length) return;
        var full = ts.map(function (t) { return t.textContent; }).join("");
        raws.forEach(function (raw) {
          var idx = full.indexOf(raw);
          while (idx >= 0) {
            // replace characters across however many runs the value spans
            var pos = 0;
            ts.forEach(function (t) {
              var tx = t.textContent, a = Math.max(idx, pos), b = Math.min(idx + raw.length, pos + tx.length);
              if (a < b) { t.textContent = tx.slice(0, a - pos) + tx.slice(a - pos, b - pos).replace(/[^\s\-\/.]/g, "X") + tx.slice(b - pos); changed = true; }
              pos += tx.length;
            });
            full = ts.map(function (t) { return t.textContent; }).join("");
            idx = full.indexOf(raw, idx + 1);
          }
        });
      });
      if (changed) z.file(parts[i], ser.serializeToString(d));
    }
    return new Uint8Array(await z.generateAsync({ type: "uint8array", compression: "DEFLATE" }));
  }

  /* ===================== Compare (redline) ===================== */
  function myers(a, b, eq) {
    var n = a.length, m = b.length, max = n + m, v = { 1: 0 }, trace = [];
    if (max === 0) return [];
    var LIMIT = 4000;
    for (var d = 0; d <= Math.min(max, LIMIT); d++) {
      trace.push(Object.assign({}, v));
      for (var k = -d; k <= d; k += 2) {
        var x = (k === -d || (k !== d && v[k - 1] < v[k + 1])) ? v[k + 1] : v[k - 1] + 1, y = x - k;
        while (x < n && y < m && eq(a[x], b[y])) { x++; y++; }
        v[k] = x;
        if (x >= n && y >= m) return backtrack(trace, a, b, d);
      }
    }
    return [{ t: "-", v: a }, { t: "+", v: b }];
  }
  function backtrack(trace, a, b, D) {
    var x = a.length, y = b.length, ops = [];
    for (var d = D; d > 0; d--) {
      var v = trace[d], k = x - y, pk = (k === -d || (k !== d && v[k - 1] < v[k + 1])) ? k + 1 : k - 1, px = v[pk], py = px - pk;
      while (x > px && y > py) { ops.push({ t: "=", v: [a[x - 1]] }); x--; y--; }
      if (x === px) { ops.push({ t: "+", v: [b[y - 1]] }); y--; } else { ops.push({ t: "-", v: [a[x - 1]] }); x--; }
    }
    while (x > 0 && y > 0) { ops.push({ t: "=", v: [a[x - 1]] }); x--; y--; }
    ops.reverse();
    var out = []; ops.forEach(function (o) { var l = out[out.length - 1]; if (l && l.t === o.t) l.v = l.v.concat(o.v); else out.push({ t: o.t, v: o.v.slice() }); });
    return out;
  }
  function toks(s) { return s.match(/\s+|[A-Za-z0-9À-ɏ'$%.,]+|[^\sA-Za-z0-9]/g) || []; }
  /* Compare two lists of paragraphs. Returns paragraphs as runs of { t: "=", "+", "-", s }. */
  function compare(pa, pb) {
    var sent = function (list) { return list.join(" ").replace(/\s+/g, " ").trim().split(/(?<=[.;:!?])\s+(?=[A-Z0-9("\u201C\[])/).map(function (x) { return x.trim(); }).filter(Boolean); };
    pa = sent(pa); pb = sent(pb);
    var blocks = myers(pa, pb, function (x, y) { return x === y; }), paras = [], stats = { ins: 0, del: 0, changed: 0, same: 0 };
    for (var i = 0; i < blocks.length; i++) {
      var bl = blocks[i];
      if (bl.t === "=") { bl.v.forEach(function (p) { paras.push([{ t: "=", s: p }]); stats.same++; }); continue; }
      var dels = bl.t === "-" ? bl.v : [], adds = bl.t === "+" ? bl.v : [];
      if (bl.t === "-" && blocks[i + 1] && blocks[i + 1].t === "+") { adds = blocks[i + 1].v; i++; }
      var k = Math.max(dels.length, adds.length);
      for (var j = 0; j < k; j++) {
        var A = dels[j], B = adds[j];
        if (A != null && B != null) {
          var ops = myers(toks(A), toks(B), function (x, y) { return x === y; }), runs = [];
          ops.forEach(function (o) { runs.push({ t: o.t, s: o.v.join("") }); if (o.t === "+") stats.ins += o.v.filter(function (w) { return /\S/.test(w); }).length; if (o.t === "-") stats.del += o.v.filter(function (w) { return /\S/.test(w); }).length; });
          paras.push(runs); stats.changed++;
        } else if (A != null) { paras.push([{ t: "-", s: A }]); stats.del += toks(A).filter(function (w) { return /\S/.test(w); }).length; stats.changed++; }
        else { paras.push([{ t: "+", s: B }]); stats.ins += toks(B).filter(function (w) { return /\S/.test(w); }).length; stats.changed++; }
      }
    }
    return { paras: paras, stats: stats };
  }
  async function redlinePdf(cmp, nameA, nameB, when) {
    var P = L(), d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.Helvetica), FB = await d.embedFont(P.StandardFonts.HelveticaBold), rgb = P.rgb;
    var pg = d.addPage([612, 792]), y = 740, X0 = 60, XM = 552, size = 10, lh = 14;
    pg.drawText("Redline comparison", { x: X0, y: y, size: 18, font: FB }); y -= 22;
    pg.drawText(safe("Original: " + nameA).slice(0, 100), { x: X0, y: y, size: 9, font: F, color: rgb(.35, .35, .4) }); y -= 12;
    pg.drawText(safe("Revised: " + nameB).slice(0, 100), { x: X0, y: y, size: 9, font: F, color: rgb(.35, .35, .4) }); y -= 12;
    pg.drawText(safe(when + "  ·  " + cmp.stats.ins + " words added, " + cmp.stats.del + " removed, " + cmp.stats.changed + " paragraphs changed"), { x: X0, y: y, size: 9, font: F, color: rgb(.35, .35, .4) }); y -= 24;
    var GREEN = rgb(0.05, 0.5, 0.25), RED = rgb(0.8, 0.12, 0.12), INK = rgb(0.1, 0.1, 0.12);
    function nl() { y -= lh; if (y < 60) { pg = d.addPage([612, 792]); y = 740; } }
    cmp.paras.forEach(function (runs) {
      var x = X0;
      runs.forEach(function (r) {
        (r.s.match(/\s+|\S+/g) || []).forEach(function (w) {
          var t = safe(w); if (!t) return;
          if (/^\s+$/.test(t)) { x += F.widthOfTextAtSize(" ", size); return; }
          var f = r.t === "=" ? F : FB, wd = f.widthOfTextAtSize(t, size);
          if (x + wd > XM) { nl(); x = X0; }
          var col = r.t === "+" ? GREEN : r.t === "-" ? RED : INK;
          pg.drawText(t, { x: x, y: y, size: size, font: f, color: col });
          if (r.t === "+") pg.drawLine({ start: { x: x, y: y - 2 }, end: { x: x + wd, y: y - 2 }, thickness: .8, color: GREEN });
          if (r.t === "-") pg.drawLine({ start: { x: x, y: y + 3.4 }, end: { x: x + wd, y: y + 3.4 }, thickness: .9, color: RED });
          x += wd;
        });
      });
      nl(); y -= 4;
    });
    d.setTitle("Redline comparison"); d.setProducer("FinalCheck");
    return save(d);
  }

  /* ===================== OCR text layer ===================== */
  /* recognize(canvas) must resolve to [{ text, x0, y0, x1, y1 }] in canvas pixels. */
  async function ocr(bytes, pages, recognize, onP) {
    var js = await openJs(bytes), layer = {};
    for (var i = 0; i < pages.length; i++) {
      var page = await js.getPage(pages[i]), r = await render(page, 2.4), words = await recognize(r.canvas);
      layer[pages[i]] = words.filter(function (w) { return w.text && w.text.trim(); }).map(function (w) {
        var a = r.vp.convertToPdfPoint(w.x0, w.y1), b = r.vp.convertToPdfPoint(w.x1, w.y0);
        return { s: safe(w.text), x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) };
      });
      if (onP) onP((i + 1) / pages.length);
    }
    close(js);
    var doc = await openLib(bytes), Fh = await doc.embedFont(L().StandardFonts.Helvetica);
    Object.keys(layer).forEach(function (n) {
      var pg = doc.getPage(+n - 1);
      layer[n].forEach(function (w) {
        if (!w.s || w.h < 2) return;
        var size = w.h * 0.95, nat = Fh.widthOfTextAtSize(w.s, size) || 1;
        try { pg.drawText(w.s, { x: w.x, y: w.y + w.h * 0.15, size: size * Math.max(.5, Math.min(1.6, w.w / nat)), font: Fh, opacity: 0 }); } catch (e) { /* skip */ }
      });
    });
    return save(doc);
  }
  root.FRE = { textToPdf: textToPdf, textKind: textKind, textOfBytes: textOfBytes, isDocx: isDocx, analyzeDocx: analyzeDocx, cleanDocx: cleanDocx, redactDocx: redactDocx, compare: compare, redlinePdf: redlinePdf, ocr: ocr, flattenAll: flattenAll, words2num: words2num, analyze: analyze, check: check, removePages: removePages, rotatePages: rotatePages, movePage: movePage, scrub: scrub, redactPage: redactPage, resize: resize, split: split, build: build, report: report, pageImage: pageImage, pageCount: pageCount, PAT: PAT, label: label, bates: bates, SIZES: SIZES, findSensitive: findSensitive };
})(window);
