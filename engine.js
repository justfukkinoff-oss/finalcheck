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
  /* Signature packets: find signature pages in every document and group them by signer. */
  async function sigPackets(files) {
    var P = L(), groups = {}, order = [];
    for (var fi = 0; fi < files.length; fi++) {
      var f = files[fi], a = f.analysis; if (!a || !a.pages) continue;
      a.pages.forEach(function (p) {
        var t = p.text;
        var isSig = /IN WITNESS WHEREOF|\[?\s*Signature [Pp]age|SIGNATURE PAGE|\bBy:\s*_{3,}|\bSignature:\s*_{3,}/.test(t) && /\b(?:Name|Title|By):/.test(t);
        if (!isSig) return;
        var names = [], m, re = /\bName:\s*([A-Z][A-Za-z.'\- ]{2,40}?)\s*(?:\n|Title:|Date:|$)/g;
        while ((m = re.exec(t))) names.push(m[1].trim());
        var ents = [], er = /\n\s*([A-Z][A-Z0-9&.,' \-]{3,60}(?:INC\.?|LLC|L\.L\.C\.|LP|LTD\.?|CORP\.?|CORPORATION|COMPANY|N\.A\.|PLC|GMBH|S\.A\.|PTE\.? LTD\.?))\s*\n/g;
        while ((m = er.exec("\n" + t))) ents.push(m[1].trim());
        var who = names.length ? names : ents.length ? ents : ["Unassigned"];
        who.forEach(function (w) { if (!groups[w]) { groups[w] = []; order.push(w); } groups[w].push({ file: f, page: p.n, doc: f.label || f.name }); });
      });
    }
    var out = [];
    for (var gi = 0; gi < order.length; gi++) {
      var w = order[gi], list = groups[w], d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.Helvetica), FB = await d.embedFont(P.StandardFonts.HelveticaBold);
      var cv = d.addPage([612, 792]);
      cv.drawText("Signature packet", { x: 72, y: 700, size: 26, font: FB });
      cv.drawText(safe(w), { x: 72, y: 664, size: 16, font: F });
      var y = 620;
      list.forEach(function (it, i) { if (y > 80) { cv.drawText(safe((i + 1) + ". " + it.doc + " - page " + it.page).slice(0, 90), { x: 72, y: y, size: 11, font: F }); y -= 18; } });
      cv.drawText("Sign each page where marked, then return all pages.", { x: 72, y: 60, size: 10, font: F, color: P.rgb(0.35, 0.35, 0.4) });
      for (var i = 0; i < list.length; i++) {
        var src = await openLib(list[i].file.bytes); var cp = (await d.copyPages(src, [list[i].page - 1]))[0]; d.addPage(cp);
        var sp = stamper(cp), tag = safe("FinalCheck signature page " + (i + 1) + " of " + list.length + " - " + list[i].doc + " p." + list[i].page).slice(0, 95);
        sp.text(tag, 36, 14, { size: 6.5, font: F, color: P.rgb(0.45, 0.47, 0.52) });
      }
      out.push({ signer: w, pages: list.length, docs: list.map(function (x) { return x.doc; }), items: list.map(function (x) { return { fileId: x.file.id, doc: x.doc, page: x.page }; }), bytes: await save(d) });
    }
    return out;
  }

  /* Signed pages back into documents. reps: [{page, bytes, srcPage}] (1-based pages). Each signed page is scaled onto the original page size. When several people sign the same page, every signed copy goes in, in order (counterparts). */
  async function insertSigned(bytes, reps) {
    var P = L(), src = await openLib(bytes), out = await P.PDFDocument.create(), byPage = {}, cache = {};
    reps.forEach(function (r) { (byPage[r.page] = byPage[r.page] || []).push(r); });
    var n = src.getPageCount();
    for (var i = 0; i < n; i++) {
      var rl = byPage[i + 1];
      if (!rl) { out.addPage((await out.copyPages(src, [i]))[0]); continue; }
      for (var q = 0; q < rl.length; q++) { var r = rl[q];
      var orig = src.getPage(i), ow = orig.getWidth(), oh = orig.getHeight(), orot = (orig.getRotation().angle || 0) % 180;
      if (orot) { var t = ow; ow = oh; oh = t; }
      var sd = cache[r.key] || (cache[r.key] = await openLib(r.bytes)), sp = sd.getPage(r.srcPage - 1), rot = (sp.getRotation().angle || 0) % 360;
      var emb = await out.embedPage(sp), w = emb.width, h = emb.height, vw = rot % 180 ? h : w, vh = rot % 180 ? w : h;
      var s = Math.min(ow / vw, oh / vh), pg = out.addPage([ow, oh]), dw = vw * s, dh = vh * s, x0 = (ow - dw) / 2, y0 = (oh - dh) / 2, D = P.degrees;
      pg.drawRectangle({ x: 0, y: 0, width: ow, height: oh, color: P.rgb(1, 1, 1) });
      if (rot === 90) pg.drawPage(emb, { x: x0, y: y0 + dh, xScale: s, yScale: s, rotate: D(-90) });
      else if (rot === 180) pg.drawPage(emb, { x: x0 + dw, y: y0 + dh, xScale: s, yScale: s, rotate: D(180) });
      else if (rot === 270) pg.drawPage(emb, { x: x0 + dw, y: y0, xScale: s, yScale: s, rotate: D(90) });
      else pg.drawPage(emb, { x: x0, y: y0, xScale: s, yScale: s });
      }
    }
    out.setProducer("FinalCheck"); return save(out);
  }
  /* Match a returned packet to the pages that were sent. Uses the FinalCheck footer when text is readable, otherwise page order (skipping the cover page). */
  async function matchSigned(bytes, items) {
    var n = await pageCount(bytes), map = [], texts = [];
    try { var doc = await pdfjsLib.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise; for (var i = 1; i <= n; i++) { var tc = await (await doc.getPage(i)).getTextContent(); texts.push(tc.items.map(function (x) { return x.str; }).join(" ")); } try { doc.destroy(); } catch (e) { } } catch (e) { texts = []; }
    var byTag = {};
    texts.forEach(function (t, i) { var m = /FinalCheck signature page (\d+) of (\d+)/.exec(t); if (m) byTag[+m[1]] = i + 1; });
    var cover = texts.length && /Signature packet/.test(texts[0] || "") ? 1 : (n === items.length + 1 ? 1 : 0);
    items.forEach(function (it, k) { var p = byTag[k + 1] || (k + 1 + cover <= n ? k + 1 + cover : 0); map.push(p); });
    return { pages: n, map: map, byFooter: Object.keys(byTag).length };
  }
  /* Closing checklist as a PDF table. rows: [{tab, title, who, status, sig}] */
  function drawChecklist(d, F, FB, rows, title) {
    var P = L(), rgb = P.rgb, pg = d.addPage([612, 792]), y = 700, first = pg;
    var done = rows.filter(function (r) { return r.status === "Done"; }).length;
    pg.drawText(safe(title || "Closing checklist"), { x: 54, y: 736, size: 18, font: FB });
    pg.drawText(done + " of " + rows.length + " items done", { x: 54, y: 716, size: 10, font: F, color: rgb(0.35, 0.37, 0.42) });
    function head() { [["Tab", 54], ["Document or item", 100], ["Responsible", 330], ["Signatures", 432], ["Status", 512]].forEach(function (c) { pg.drawText(c[0], { x: c[1], y: y, size: 9, font: FB }); }); pg.drawLine({ start: { x: 54, y: y - 6 }, end: { x: 558, y: y - 6 }, thickness: 0.8 }); y -= 22; }
    head();
    rows.forEach(function (r) {
      var lines = wrap(F, r.title, 9.5, 220).slice(0, 3), hgt = Math.max(1, lines.length) * 12 + 10;
      if (y - hgt < 60) { pg = d.addPage([612, 792]); y = 740; head(); }
      var col = r.status === "Done" ? rgb(0.06, 0.6, 0.32) : r.status === "Waiting" ? rgb(0.8, 0.5, 0) : rgb(0.35, 0.37, 0.42);
      pg.drawText(safe(r.tab || "-"), { x: 54, y: y, size: 9.5, font: FB });
      lines.forEach(function (ln, k) { pg.drawText(ln, { x: 100, y: y - k * 12, size: 9.5, font: F }); });
      pg.drawText(safe(r.who || "-").slice(0, 20), { x: 330, y: y, size: 9.5, font: F });
      pg.drawText(safe(r.sig || "-"), { x: 432, y: y, size: 9.5, font: F });
      pg.drawRectangle({ x: 508, y: y - 4, width: 50, height: 15, color: col, opacity: 0.14 });
      pg.drawText(safe(r.status), { x: 512, y: y, size: 9, font: FB, color: col });
      y -= hgt;
    });
    return first;
  }
  async function checklistPdf(rows, title) {
    var P = L(), d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.Helvetica), FB = await d.embedFont(P.StandardFonts.HelveticaBold);
    drawChecklist(d, F, FB, rows, title); d.setTitle(safe(title || "Closing checklist")); d.setProducer("FinalCheck"); return save(d);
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
        var cv = out.addPage([612, 792]), big = o.binder ? 40 : 46, tw = FB.widthOfTextAtSize(lab.toUpperCase(), big);
        cv.drawText(lab.toUpperCase(), { x: (612 - tw) / 2, y: 430, size: big, font: FB, color: rgb(0, 0, 0) });
        if (o.binder) { cv.drawRectangle({ x: 540, y: 600 - (e % 8) * 62, width: 72, height: 54, color: rgb(0.12, 0.13, 0.18) }); var tl2 = label(o.style, e); cv.drawText(tl2, { x: 576 - FB.widthOfTextAtSize(tl2, 18) / 2, y: 620 - (e % 8) * 62, size: 18, font: FB, color: rgb(1, 1, 1) }); }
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
    if (o.checklist && o.checklist.length) {
      step("Adding closing checklist");
      var tmp = await P.PDFDocument.create(), tF = await tmp.embedFont(P.StandardFonts.Helvetica), tB = await tmp.embedFont(P.StandardFonts.HelveticaBold);
      drawChecklist(tmp, tF, tB, o.checklist, "Closing checklist");
      var at = indexAt >= 0 ? indexAt + 1 : exhibits.length ? exhibits[0].first : out.getPageCount(), cps = await out.copyPages(tmp, tmp.getPageIndices());
      cps.forEach(function (p, k) { out.insertPage(at + k, p); });
      marks.forEach(function (m) { if (m.page >= at) m.page += cps.length; });
      exhibits.forEach(function (x) { if (x.first >= at) { x.first += cps.length; x.last += cps.length; } });
      marks.push({ title: "Closing checklist", page: at }); marks.sort(function (a, b) { return a.page - b.page; });
    }
    var bStart = o.bates && o.bates.on ? o.bates.start : null;
    if (indexAt >= 0) {
      step("Writing index");
      var ip = out.getPage(indexAt), y = 700;
      ip.drawText(safe(o.title || "Index of exhibits"), { x: 72, y: 730, size: 18, font: FB });
      ip.drawText(o.bates && o.bates.on ? "Bates range" : "Pages", { x: 430, y: y, size: 10, font: FB });
      ip.drawText(o.binder ? "Tab" : "Exhibit", { x: 72, y: y, size: 10, font: FB }); ip.drawText("Description", { x: 160, y: y, size: 10, font: FB });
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

  /* Demo filing with fictional, deliberately flawed documents. */
  async function demo() {
    var P = L(), rgb = P.rgb, files = [];
    async function mkDoc(title, pages, opts) {
      opts = opts || {};
      var d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.TimesRoman), FB = await d.embedFont(P.StandardFonts.TimesRomanBold);
      if (opts.author) { d.setAuthor(opts.author); d.setTitle(title + " (draft)"); }
      pages.forEach(function (body, i) {
        if (body === "BLANK") { d.addPage([612, 792]); return; }
        var land = body && body.land, pg = d.addPage(land ? [792, 612] : [612, 792]), y = (land ? 612 : 792) - 80;
        pg.drawText(title.toUpperCase(), { x: 72, y: y, size: 13, font: FB }); y -= 30;
        (body.lines || body).forEach(function (t, li) { wrap(F, t, 12, (land ? 792 : 612) - 144).forEach(function (ln) { pg.drawText(ln, { x: 72, y: y, size: 12, font: F }); if (body.cover === li) pg.drawRectangle({ x: 70, y: y - 4, width: F.widthOfTextAtSize(ln, 12) + 4, height: 16, color: rgb(0, 0, 0) }); y -= 17; }); y -= 6; });
        pg.drawText(String(i + 1), { x: 300, y: 36, size: 10, font: F });
      });
      return save(d);
    }
    var lorem = "This sample document is fictional and was created by FinalCheck for demonstration. The parties, facts and numbers are invented and do not describe real people or cases.";
    files.push({ name: "Motion to Modify.pdf", role: "main", label: "Motion to modify", bytes: await mkDoc("Petitioner's Motion to Modify", [[lorem, "Petitioner Jordan Sample asks the Court to modify the prior order for the reasons stated below and in the attached exhibits.", "1. The parties' circumstances have changed materially since the order was signed.", "2. The supporting records are attached as Exhibits A through D."], [lorem, "Respectfully submitted, Counsel for Petitioner."]], { author: "J. Smith, Paralegal" }) });
    files.push({ name: "Exhibit A - Lease.pdf", role: "exhibit", desc: "Residential lease, signed copy", bytes: await mkDoc("Residential Lease", [[lorem, "Tenant agrees to pay rent on the first day of each month."], { land: true, lines: [lorem, "Schedule of payments (wide table page that was scanned sideways)."] }, [lorem, "Signature page."]]) });
    files.push({ name: "Exhibit B - Bank statement.pdf", role: "exhibit", desc: "Bank statement, March", bytes: await mkDoc("Account Statement", [[lorem, "Account holder: Jordan Sample. Account number: 4471 2290 1183 556.", "SSN on file: 123-45-6789. Date of birth: 04/12/1986."], "BLANK", [lorem, "Closing balance and transaction list."]]) });
    files.push({ name: "Exhibit C - Report.pdf", role: "exhibit", desc: "Incident report, partly redacted", bytes: await mkDoc("Incident Report", [{ cover: 2, lines: [lorem, "Witness statement taken on the date of the incident.", "Confidential informant name: Taylor Example Witness"] }, { lines: [lorem, "Minor child Riley Sample Doe was present.", "Notes continue on this page."] }]) });
    files.push({ name: "Exhibit D - Photos.pdf", role: "exhibit", desc: "Photographs of the property", bytes: await mkDoc("Photographs", [[lorem, "Photograph 1: front entrance."], [lorem, "Photograph 1: front entrance."]]) });
    return files;
  }

  var DEMO_DOCX = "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";
  async function demoDeal() {
    var P = L(), files = [];
    async function doc(title, pages, author) {
      var d = await P.PDFDocument.create(), F = await d.embedFont(P.StandardFonts.TimesRoman), FB = await d.embedFont(P.StandardFonts.TimesRomanBold);
      if (author) d.setAuthor(author);
      pages.forEach(function (lines) {
        var pg = d.addPage([612, 792]), y = 712;
        pg.drawText(title.toUpperCase(), { x: 72, y: y, size: 13, font: FB }); y -= 30;
        lines.forEach(function (t) { t.split("\n").forEach(function (part) { wrap(F, part, 11.5, 468).forEach(function (ln) { pg.drawText(ln, { x: 72, y: y, size: 11.5, font: F }); y -= 16; }); }); y -= 6; });
      });
      return save(d);
    }
    var note = "Fictional sample created by FinalCheck for demonstration. All companies, people and numbers are invented.";
    files.push({ name: "Asset Purchase Agreement.pdf", role: "main", label: "Asset Purchase Agreement", bytes: await doc("Asset Purchase Agreement", [
      [note, "This Asset Purchase Agreement is dated 03/04/2026 between NORTHWIND LABS, INC. (\"Buyer\") and [SELLER NAME] (\"Seller\").",
       "1. Definitions. Terms are defined in Schedule 1.1.", "2. Purchase Price. Buyer shall pay $1,250,000 (One Hundred Twenty-Five Thousand Dollars) at Closing, subject to Section 2.3.",
       "2.1 Escrow. EUR 50,000 shall be held in escrow under the Escrow Agreement attached as Exhibit B.", "2.2 Adjustments. As set out in Section 7.4.", "3. Closing. Closing shall occur on [DATE].", "4. Representations. Seller makes the representations in Schedule 4.", "5. Covenants. TBD", "6. Termination. Either party may terminate under Section 6.1."],
      ["7. Wire instructions. Pay to IBAN DE89 3704 0044 0532 0130 00, SWIFT: COBADEFFXXX.", "8. Notices. Notices go to legal@northwind-example.com or +44 20 7946 0958.", "9. Governing law. Delaware.",
       "IN WITNESS WHEREOF, the parties have signed this Agreement.", "NORTHWIND LABS, INC.\nBy: ________________\nName: Avery Example\nTitle: CEO", "SELLER\nBy: ________________\nName: ________________\nTitle: ________________"]
    ], "Draft - K. Associate") });
    files.push({ name: "Schedule 1.1 - Definitions.pdf", role: "exhibit", desc: "Schedule 1.1 Definitions", bytes: await doc("Schedule 1.1", [[note, "\"Business\" means the analytics business of Seller.", "\"Closing\" has the meaning in Section 3."]]) });
    files.push({ name: "Escrow Agreement.pdf", role: "exhibit", desc: "Exhibit B Escrow Agreement", bytes: await doc("Escrow Agreement", [[note, "Escrow Agent shall hold the Escrow Amount.", "IN WITNESS WHEREOF the parties sign below.", "NORTHWIND LABS, INC.\nBy: ________________\nName: Avery Example\nTitle: CEO", "ESCROW AGENT\nBy: ________________\nName: Jordan Trustee\nTitle: VP"]]) });
    var bin = atob(DEMO_DOCX), dx = new Uint8Array(bin.length); for (var q = 0; q < bin.length; q++) dx[q] = bin.charCodeAt(q);
    files.push({ name: "Asset Purchase Agreement v2.docx", role: "exhibit", desc: "Revised draft from the other side (Word)", bytes: dx });
    files.push({ name: "Board Consent.pdf", role: "exhibit", desc: "Board consent approving the purchase", bytes: await doc("Unanimous Written Consent of the Board", [[note, "The Board approves the Asset Purchase Agreement.", "Director signature page.", "By: ________________\nName: Avery Example", "By: ________________\nName: Casey Director"]]) });
    return files;
  }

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
  root.FRE = { insertSigned: insertSigned, matchSigned: matchSigned, checklistPdf: checklistPdf, isDocx: isDocx, analyzeDocx: analyzeDocx, cleanDocx: cleanDocx, redactDocx: redactDocx, compare: compare, redlinePdf: redlinePdf, ocr: ocr, demoDeal: demoDeal, flattenAll: flattenAll, sigPackets: sigPackets, words2num: words2num, analyze: analyze, check: check, removePages: removePages, rotatePages: rotatePages, movePage: movePage, scrub: scrub, redactPage: redactPage, resize: resize, split: split, build: build, report: report, pageImage: pageImage, pageCount: pageCount, demo: demo, PAT: PAT, label: label, bates: bates, SIZES: SIZES, findSensitive: findSensitive };
})(window);
