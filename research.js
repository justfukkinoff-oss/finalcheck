/* Final✅️ research: case-law search and filing review for criminal and habeas work.
   Text analysis runs on the device. Online searches send only the keywords the user approves. */
(function (root) {
  "use strict";
  var STOP = ("a about above after again against all also am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my no nor not now of off on once only or other our ours out over own same she should so some such than that the their them then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours shall may said wherein thereof therein herein hereby whereby such each one two first second third plurality least means method system apparatus device configured comprising comprises comprise including includes include having based using used use via within without upon thereto one-or-more further wherein claim claims embodiment embodiments invention present example examples figure fig provide provided providing least portion portions member members unit units element elements least set sets least court plaintiff defendant case party parties filed filing motion order respondent petitioner appellant appellee pursuant section rule rules texas state states united inc llc corp company").split(/\s+/);
  var STOPSET = {}; STOP.forEach(function (w) { STOPSET[w] = 1; });
  function stem(w) { return w.replace(/(ies)$/, "y").replace(/(ing|edly|ed|es|s)$/, "").replace(/(ly)$/, ""); }
  function words(t) { return (String(t || "").toLowerCase().match(/[a-z][a-z\-]{2,}/g) || []).filter(function (w) { return !STOPSET[w] && w.length > 2; }); }
  function terms(t) { var o = {}; words(t).forEach(function (w) { var s = stem(w); if (s.length > 2 && !STOPSET[s]) o[s] = (o[s] || 0) + 1; }); return o; }
  function keywords(t, n) {
    var tf = terms(t), best = {};
    words(t).forEach(function (w) { var s = stem(w); if (!best[s] || w.length < best[s].length) best[s] = w; });
    var bi = {}, ws = words(t);
    for (var i = 0; i < ws.length - 1; i++) { var b = ws[i] + " " + ws[i + 1]; bi[b] = (bi[b] || 0) + 1; }
    var phrases = Object.keys(bi).filter(function (b) { return bi[b] >= 2; }).sort(function (a, b) { return bi[b] - bi[a]; }).slice(0, 4);
    var single = Object.keys(tf).sort(function (a, b) { return tf[b] - tf[a] || b.length - a.length; }).map(function (s) { return best[s] || s; });
    var out = phrases.slice();
    single.forEach(function (w) { if (out.length < (n || 10) && !out.some(function (p) { return p.indexOf(w) >= 0; })) out.push(w); });
    return out.slice(0, n || 10);
  }
  /* Overlap score (0-100): how many of the reference's content terms appear in your text, and how many of your key terms appear in the reference. */
  function overlap(mine, theirs, keys) {
    var A = terms(mine), B = terms(theirs), bk = Object.keys(B);
    if (!bk.length) return 0;
    var hit = bk.filter(function (k) { return A[k]; }).length / bk.length;
    var kk = (keys || []).map(function (k) { return k.split(" ").map(stem); });
    var khit = kk.length ? kk.filter(function (parts) { return parts.every(function (p) { return B[p]; }); }).length / kk.length : hit;
    return Math.round(Math.min(1, 0.55 * hit + 0.45 * khit) * 100);
  }
  function band(p) { return p >= 50 ? "high" : p >= 25 ? "medium" : "low"; }

  /* ---------- case descriptions ---------- */
  var ISSUES = [
    ["motion to suppress", /suppress|exclusionary rule/i], ["search warrant", /search warrant|warrantless|affidavit for (?:a )?(?:search )?warrant/i],
    ["search and seizure", /search and seizure|fourth amendment|unreasonable search/i], ["consent to search", /consent to search|consensual search/i],
    ["automobile exception", /traffic stop|automobile exception|inventory search/i], ["miranda and interrogation", /miranda|custodial interrogation|invocation of (?:counsel|rights)/i],
    ["confession", /confession|admission|voluntariness/i], ["eyewitness identification", /line-?up|photo array|eyewitness|suggestive identification/i],
    ["ineffective assistance of counsel", /ineffective assistance|deficient performance|prejudice under strickland|strickland/i], ["speedy trial", /speedy trial|sixth amendment right to a speedy/i],
    ["due process", /due process|brady|favorable evidence|prosecutorial misconduct/i], ["double jeopardy", /double jeopardy/i],
    ["confrontation", /confrontation clause|testimonial hearsay/i], ["jury selection", /batson|peremptory|voir dire/i],
    ["sentencing", /sentence|sentencing guidelines|consecutive|enhancement/i], ["jury instructions", /jury instruction|lesser[- ]included/i],
    ["sufficiency of the evidence", /sufficiency of the evidence|insufficient evidence/i], ["guilty plea", /guilty plea|plea agreement|nolo contendere|plea colloquy/i],
    ["bail and detention", /bail|detention hearing|pretrial release/i], ["habeas corpus", /habeas|2254|2255|2241/i],
    ["exhaustion", /exhaust(?:ion)?|procedural default|fair presentation/i], ["AEDPA deadline", /2244|antiterrorism|one-year|time-?barred|limitations period/i],
    ["post-conviction relief", /post-?conviction|collateral attack|state habeas/i], ["probation violation", /probation violation|revocation hearing/i],
    ["sex offender registration", /sex offender|registration requirement|sorna/i], ["immigration consequences", /deport|removal|padilla/i],
    ["excessive force", /excessive force|prison conditions|deliberate indifference/i], ["qualified immunity", /qualified immunity/i]
  ];
  function readCase(text) {
    var t = String(text || ""), found = ISSUES.filter(function (i) { return i[1].test(t); }).map(function (i) { return i[0]; }).slice(0, 4);
    return { issues: found, keywords: keywords(t, 8) };
  }
  function caseQuery(issues, keys) {
    var q = issues.slice(0, 2).map(function (i) { return '"' + i + '"'; }).join(" AND ");
    var k = keys.filter(function (w) { return !issues.some(function (i) { return i.indexOf(w) >= 0; }); }).slice(0, 5);
    if (k.length) q += (q ? " AND " : "") + "(" + k.join(" OR ") + ")";
    return q || keys.join(" ");
  }
  var COURTS = [
    ["", "All courts"], ["scotus", "U.S. Supreme Court"], ["scotus ca1 ca2 ca3 ca4 ca5 ca6 ca7 ca8 ca9 ca10 ca11 cadc", "Federal appeals courts"],
    ["ca10 oklaed okland oklwd", "Tenth Circuit and Oklahoma federal courts"], ["okla oklacrimapp", "Oklahoma state courts"],
    ["ca5 texapp texcrimapp", "Fifth Circuit and Texas state courts"]
  ];

  /* ---------- filing review (theirs or ours) ---------- */
  function cites(court, state) {
    var fed = court === "federal";
    /* Federal criminal and habeas papers follow the criminal rules and the habeas rules;
       state practice varies, so state copies point at the court's own rules instead of guessing. */
    return {
      sign: fed ? "Fed. R. Crim. P. 49" : "Your court's local rules on signatures",
      service: fed ? "Fed. R. Crim. P. 49" : "Your court's service rule",
      relief: fed ? "Fed. R. Crim. P. 47" : "Your court's motion practice rule",
      challenge: fed ? "Fed. R. Crim. P. 12(b)" : "Your court's rule for challenging a charging document",
      privacy: fed ? "Fed. R. Crim. P. 49.1" : null
    };
  }
  function review(text, side, issues, ctx) {
    var t = String(text || ""), low = t.toLowerCase(), out = [], C = cites(ctx.court, ctx.state), ours = side === "ours";
    function add(sev, title, why, theirsOpts, oursOpts, cite, q) { out.push({ sev: sev, title: title, why: why, options: ours ? oursOpts : theirsOpts, cite: cite, q: q }); }
    var kind = /petition|complaint/i.test(t.slice(0, 3000)) ? "pleading" : /\bmotion\b/i.test(t.slice(0, 3000)) ? "motion" : /affidavit|declaration/i.test(t.slice(0, 3000)) ? "declaration" : "filing";
    var legal = /\b(court|cause no|case no|civil action|plaintiff|defendant|petitioner|respondent|movant)\b/i.test(t.slice(0, 4000));
    if (legal && !/\/s\/|signature|respectfully submitted|signed|by:\s*_|attorney for|counsel for/i.test(low))
      add("must", "No signature block found", "Court papers generally must be signed by an attorney of record or the party.", ["Point out the missing signature; an unsigned paper may be stricken if not promptly corrected.", "Check whether a corrected copy was filed."], ["Add the signature block before filing."], C.sign, "unsigned pleading strike signature requirement");
    if (legal && !/certificate of service|served (?:a )?(?:true|copy)|was served|service list/i.test(low) && kind !== "declaration")
      add("should", "No certificate of service", "Most filings must state how and when the other parties were served.", ["Check when and how you were actually served; this can change your response deadline.", "Raise the service defect if it affected you."], ["Add a certificate of service listing every party and the method of service."], C.service, "defective service certificate of service response deadline");
    if (kind === "pleading" && !/wherefore|prays|prayer|relief requested|demand for judgment|request(?:s)? that the court/i.test(low))
      add("should", "No request for relief found", "A petition or complaint should say what relief is asked for.", ["Consider a challenge to the pleading for failing to state the relief sought."], ["Add a prayer or demand for relief."], C.relief, "failure to state relief sought pleading deficiency");
    if (kind === "pleading" && /\b(habeas|2254|2255|2241)\b/i.test(low) && !/custody|custodian|in custody|judgment of conviction|sentence imposed/i.test(low))
      add("must", "No custody or judgment details", "A habeas petition has to name the custodian and identify the judgment or sentence being challenged.", ["Check whether the petition says who holds the petitioner and which judgment it attacks."], ["Name the custodian, the court of conviction and the date of judgment."], "Rules Governing § 2254 Cases, Rule 2(a)-(c)", "habeas petition custodian judgment identified");
    if (legal && !/\b(venue|district|division)\b/i.test(low))
      add("should", "No venue or district", "The paper should say which court and district it is filed in, so the clerk and the other side can tell where it belongs.", ["Check that the filing was made in the right district; a wrong venue can be challenged."], ["Name the district and division in the caption."], ctx.court === "federal" ? "28 U.S.C. § 1391; Fed. R. Crim. P. 18" : "Your court's venue rule", "venue district division improper");
    if (kind === "declaration" && !/penalty of perjury|sworn|subscribed and sworn|notary/i.test(low))
      add("must", "Declaration or affidavit not sworn", "An unsworn declaration generally must be made under penalty of perjury, or the affidavit must be notarized.", ["Consider objecting to the declaration as evidence."], ["Add the penalty-of-perjury statement or have it notarized."], "28 U.S.C. 1746" + (ctx.state === "TX" ? "; Tex. Civ. Prac. & Rem. Code 132.001" : ""), "unsworn declaration penalty of perjury objection");
    (issues || []).forEach(function (x) {
      if (x.code === "covered") add("must", "Text readable under black boxes", "Something meant to be hidden can still be read.", ["If it looks privileged or confidential, stop reading and tell the sender; ethics rules generally require notice of documents sent by mistake (ABA Model Rule 4.4(b) and your state's version).", "Do not rely on the hidden text until the ethics question is resolved."], ["Use true redaction before filing."], "ABA Model Rule 4.4(b)", "inadvertent disclosure privileged document notify sender");
      else if (/^sens/.test(x.code) && x.sev === "must") add("must", x.title + " not redacted", "The filing shows personal data the court's privacy rule requires to be removed.", ["Consider asking the filer to file a redacted copy, or moving to seal or redact the record."], ["Redact it before filing."], (x.cite && x.cite.text) || C.privacy || "Your court's privacy rule", "motion to seal redact personal identifiers filing");
      else if (x.code === "docxhidden" || x.code === "hidden") add("should", "Hidden comments, tracked changes or metadata", "Hidden data can reveal drafts or internal notes.", ["Check your state's ethics opinions before reviewing metadata from the other side; they differ by state."], ["Remove hidden data before sending."], "State ethics opinions on metadata", "metadata inadvertent disclosure ethics opinion");
      else if (x.code === "missingatt") add("should", "Exhibit mentioned but not attached", x.detail, ["Ask for the missing exhibit; consider objecting to reliance on evidence not in the record."], ["Attach every exhibit you reference."], null, "exhibit not attached objection record evidence");
      else if (x.code === "placeholder" || x.code === "xref") add("should", x.title, x.detail, ["Note the drafting error; it may show the document was rushed or incomplete."], ["Fix before filing."], null, null);
      else if (x.code === "amount") add("must", "Amount in numbers and words differ", x.detail, ["Point out the inconsistency; ask which figure the filer relies on."], ["Make the numbers and words match."], null, "conflicting amount words numbers ambiguity construed");
      else if (x.code === "dates") add("should", "Dates that can be read two ways", x.detail, ["Confirm the intended date before calculating deadlines."], ["Write dates out in full."], null, null);
    });
    return { kind: legal ? kind : "document", findings: out };
  }

  /* ---------- online search (opt-in) ---------- */
  /* In the Android app every request goes through the native bridge, so the
     network stack is the app's own and no cross-origin rule applies. */
  function nativeHttp() { try { var c = root.FinalCheck; return c && c.httpRequest ? c : null; } catch (e) { return null; } }
  function statusError(code) {
    return code === 401 || code === 403 ? "The key was not accepted. Check it in Settings."
      : code === 429 ? "Too many searches. Wait a minute and try again."
      : "HTTP " + code;
  }
  function nativeCall(n, url, headers, binary) {
    var out = JSON.parse(n.httpRequest("GET", url, JSON.stringify(headers || {}), !!binary));
    if (out.error) throw new Error("The service could not be reached. Check your connection and try again.");
    if (out.status >= 400) throw new Error(statusError(out.status));
    return out.body;
  }
  async function getJSON(url, headers) {
    var n = nativeHttp();
    if (n) return JSON.parse(nativeCall(n, url, headers, false));
    var res; try { res = await fetch(url, { headers: headers || {}, referrerPolicy: "no-referrer", credentials: "omit" }); } catch (e) { throw new Error("Could not reach the service. Check your connection and try again."); }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? "The key was not accepted. Check it in Settings." : res.status === 429 ? "Too many searches. Wait a minute and try again." : "HTTP " + res.status);
    return res.json();
  }
  function firstArray(o) { if (Array.isArray(o)) return o; if (!o || typeof o !== "object") return []; for (var k in o) { if (Array.isArray(o[k]) && o[k].length && typeof o[k][0] === "object") return o[k]; } for (var k2 in o) { var a = firstArray(o[k2]); if (a.length) return a; } return []; }
  function pick(o, re, depth) { depth = depth || 0; if (!o || typeof o !== "object" || depth > 3) return ""; for (var k in o) { if (re.test(k) && (typeof o[k] === "string" || typeof o[k] === "number")) return String(o[k]); } for (var k2 in o) { if (o[k2] && typeof o[k2] === "object") { var v = pick(o[k2], re, depth + 1); if (v) return v; } } return ""; }
  async function cases(q, court, token) {
    var url = "https://www.courtlistener.com/api/rest/v4/search/?type=o&order_by=" + encodeURIComponent("score desc") + "&q=" + encodeURIComponent(q) + (court ? "&court=" + encodeURIComponent(court) : "");
    var data = await getJSON(url, { Authorization: "Token " + token, Accept: "application/json" });
    return (data.results || []).map(function (r) {
      var snip = ((r.opinions && r.opinions[0] && r.opinions[0].snippet) || r.snippet || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      return { opinionId: r.opinions && r.opinions[0] && r.opinions[0].id, name: r.caseName || r.caseNameFull || "Case", court: r.court || r.court_id || "", date: r.dateFiled || "", cite: (r.citation || []).join(", "), cited: r.citeCount || 0, snippet: snip.slice(0, 320), url: r.absolute_url ? "https://www.courtlistener.com" + r.absolute_url : "" };
    });
  }
  function courtListenerUrl(q, court) { return "https://www.courtlistener.com/?type=o&q=" + encodeURIComponent(q) + (court ? "&court=" + encodeURIComponent(court) : ""); }

  /* ---------- in-app reading (no leaving the app) ---------- */
  function htmlToText(html) {
    var d = new DOMParser().parseFromString("<div>" + String(html || "").replace(/<\/(p|div|h\d|li|blockquote|tr)>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n") + "</div>", "text/html");
    return (d.body.textContent || "").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*(\n\s*)+/g, "\n\n").trim();
  }
  async function opinion(id, token) {
    var o = await getJSON("https://www.courtlistener.com/api/rest/v4/opinions/" + encodeURIComponent(id) + "/?fields=plain_text,html_with_citations,html,html_lawbox,html_columbia,xml_harvard,author_str,type", { Authorization: "Token " + token, Accept: "application/json" });
    var t = (o.plain_text || "").trim();
    if (!t) t = htmlToText(o.html_with_citations || o.html || o.html_lawbox || o.html_columbia || o.xml_harvard || "");
    return { text: t, author: o.author_str || "", type: o.type || "" };
  }
  function b64bytes(s) { var b = atob(String(s).replace(/^data:[^,]+,/, "")), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  async function getBytes(url, headers) {
    var n = nativeHttp();
    if (n) return b64bytes(nativeCall(n, url, headers, true));
    var res = await fetch(url, { headers: headers || {}, referrerPolicy: "no-referrer", credentials: "omit" }); if (!res.ok) throw new Error("HTTP " + res.status); return new Uint8Array(await res.arrayBuffer());
  }
  root.FRX = { keywords: keywords, overlap: overlap, band: band, readCase: readCase, caseQuery: caseQuery, COURTS: COURTS, review: review, cases: cases, courtListenerUrl: courtListenerUrl, terms: terms, opinion: opinion, htmlToText: htmlToText };
})(window);
