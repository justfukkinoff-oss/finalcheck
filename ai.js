/* Final✅️ optional AI: bring your own key, OpenAI-compatible endpoints.
   Nothing here runs unless the user turns it on and adds a key. Every request
   goes through the native bridge in the app (no CORS, no proxy) or plain fetch
   in a browser. The key is kept in this device's app storage and is never
   included in a firm settings file. */
(function (root) {
  "use strict";
  var STORE = "fr.ai";
  var PROVIDERS = [
    { id: "openrouter", name: "OpenRouter", base: "https://openrouter.ai/api/v1", note: "One key for most models" },
    { id: "nvidia", name: "NVIDIA NIM", base: "https://integrate.api.nvidia.com/v1", note: "NVIDIA build.nvidia.com key" },
    { id: "custom", name: "Custom endpoint", base: "", note: "Any OpenAI-compatible server" }
  ];
  var LEVELS = [
    ["off", "Off", "Never ask the model to reason first"],
    ["auto", "Auto", "Use the model's own default"],
    ["low", "Low", "Fastest, for simple checks"],
    ["balanced", "Balanced", "Medium effort"],
    ["deep", "Deep", "Harder questions, slower"],
    ["max", "Max", "Most effort the model allows"]
  ];
  var TASKS = [{ id: "text", name: "Review and chat", note: "Reads filing text and answers questions" }];

  function load() {
    var d = { on: false, provider: "openrouter", base: "", key: "", models: {}, reasoning: "auto", maxTokens: 2048, list: [] };
    try {
      var s = JSON.parse(localStorage.getItem(STORE) || "{}");
      for (var k in s) if (s[k] !== undefined && s[k] !== null) d[k] = s[k];
      d.models = d.models || {}; d.list = Array.isArray(d.list) ? d.list : [];
    } catch (e) { /* first run */ }
    if (!d.base) d.base = baseOf(d.provider);
    return d;
  }
  function save(patch) {
    var d = load();
    for (var k in patch || {}) d[k] = patch[k];
    try { localStorage.setItem(STORE, JSON.stringify(d)); } catch (e) { /* storage full */ }
    return d;
  }
  function baseOf(id) { var p = PROVIDERS.filter(function (x) { return x.id === id; })[0]; return p ? p.base : ""; }
  function providerName(id) { var p = PROVIDERS.filter(function (x) { return x.id === id; })[0]; return p ? p.name : id; }
  function levelName(id) { var l = LEVELS.filter(function (x) { return x[0] === id; })[0]; return l ? l[1] : "Auto"; }
  function taskModel(cfg, task) { return (cfg.models || {})[task || "text"] || ""; }
  function ready(cfg) { cfg = cfg || load(); return !!(cfg.on && cfg.key && taskModel(cfg, "text")); }
  function trimBase(b) { return String(b || "").trim().replace(/\/+$/, ""); }
  function chatUrl(cfg) { return trimBase(cfg.base) + "/chat/completions"; }
  function modelsUrl(cfg) { return trimBase(cfg.base) + "/models"; }

  /* ---------- transport ---------- */
  function native() { try { var c = root.FinalCheck; return c && c.httpPost ? c : null; } catch (e) { return null; } }
  function bad(status, body) {
    var msg = "";
    try { var j = JSON.parse(body); msg = (j.error && (j.error.message || j.error)) || j.message || j.detail || ""; } catch (e) { msg = String(body || "").slice(0, 180); }
    if (typeof msg !== "string") msg = String(msg);
    if (status === 401 || status === 403) return new Error("The key was not accepted. Check it in Settings.");
    if (status === 402) return new Error("That provider says the account is out of credit.");
    if (status === 404) return new Error(msg || "That endpoint or model was not found.");
    if (status === 429) return new Error("Rate limited or out of quota. Wait and try again.");
    return new Error(msg || "The provider returned HTTP " + status + ".");
  }
  async function request(method, url, headers, body) {
    var n = native();
    if (n) {
      var out;
      try { out = JSON.parse(n.httpPost(url, JSON.stringify(headers || {}), body || "")); }
      catch (e) { throw new Error("The request could not be made on this device."); }
      if (out.error) throw new Error("Could not reach the provider. Check your connection and the base URL.");
      if (out.status >= 400) throw bad(out.status, out.body);
      return out.body;
    }
    var res;
    try { res = await fetch(url, { method: method, headers: headers || {}, body: body || undefined, referrerPolicy: "no-referrer", credentials: "omit" }); }
    catch (e) { throw new Error("Could not reach the provider. Check your connection and the base URL (some servers block browser requests)."); }
    var txt = await res.text();
    if (!res.ok) throw bad(res.status, txt);
    return txt;
  }
  function headers(cfg) {
    return { Authorization: "Bearer " + String(cfg.key || "").trim(), "Content-Type": "application/json" };
  }

  /* ---------- models ---------- */
  async function listModels(cfg) {
    cfg = cfg || load();
    if (!cfg.key) throw new Error("Add a key first.");
    if (!trimBase(cfg.base)) throw new Error("Add a base URL first.");
    var raw = await request("GET", modelsUrl(cfg), headers(cfg), "");
    var data = [];
    try { var j = JSON.parse(raw); data = Array.isArray(j) ? j : (j.data || j.models || []); } catch (e) { throw new Error("That endpoint did not return a model list. Check the base URL."); }
    var out = data.map(function (m) {
      if (typeof m === "string") return { id: m, name: m };
      return { id: m.id || m.name || "", name: m.name || m.id || "", context: m.context_length || (m.top_provider && m.top_provider.context_length) || 0 };
    }).filter(function (m) { return m.id; });
    if (!out.length) throw new Error("The model list was empty.");
    return out;
  }

  /* ---------- chat ---------- */
  function reasoningBody(cfg) {
    var b = {}, lv = cfg.reasoning || "auto";
    if (lv === "off" || lv === "auto") return b;
    var effort = lv === "low" ? "low" : lv === "balanced" ? "medium" : "high";
    if (cfg.provider === "openrouter") b.reasoning = { effort: effort };
    else b.reasoning_effort = effort;
    return b;
  }
  async function chat(cfg, messages, opts) {
    cfg = cfg || load(); opts = opts || {};
    var model = opts.model || taskModel(cfg, opts.task || "text");
    if (!cfg.key) throw new Error("Add a key in Settings → AI.");
    if (!trimBase(cfg.base)) throw new Error("Add a base URL in Settings → AI.");
    if (!model) throw new Error("Pick a model in Settings → AI.");
    var body = { model: model, messages: messages, temperature: opts.temperature != null ? opts.temperature : 0.2, max_tokens: opts.maxTokens || cfg.maxTokens || 2048, stream: false };
    var extra = reasoningBody(cfg); for (var k in extra) body[k] = extra[k];
    var raw = await request("POST", chatUrl(cfg), headers(cfg), JSON.stringify(body));
    var j;
    try { j = JSON.parse(raw); } catch (e) { throw new Error("The provider sent a reply that was not JSON. Check the base URL ends at /v1."); }
    if (j.error) throw new Error(j.error.message || String(j.error));
    var msg = j.choices && j.choices[0] && (j.choices[0].message || j.choices[0].delta);
    var text = (msg && (msg.content || msg.reasoning_content)) || "";
    if (Array.isArray(text)) text = text.map(function (p) { return p.text || ""; }).join("");
    if (!text) throw new Error("The model returned an empty answer. Try another model.");
    return { text: String(text), model: j.model || model, usage: j.usage || null };
  }
  function test(cfg) {
    return chat(cfg, [{ role: "user", content: "Reply with exactly: connection ok" }], { maxTokens: 32, temperature: 0 });
  }

  /* ---------- prompts ---------- */
  function profileLine(ctx) {
    ctx = ctx || {};
    var bits = [];
    if (ctx.area) bits.push(ctx.area);
    if (ctx.court) bits.push(ctx.court === "federal" ? "federal court" : (ctx.stateName || ctx.state || "state court"));
    return bits.length ? "The lawyer's practice: " + bits.join(", ") + "." : "";
  }
  var SYSTEM = [
    "You are a careful paralegal helping a solo criminal defense and habeas lawyer check a filing before it goes to court.",
    "Work only from the text you are given. If something is not in the text, say you cannot tell.",
    "Never invent case names, citations, statutes or rule numbers. If a rule matters and you are not certain of the number, describe the rule instead of guessing.",
    "Prioritise: jurisdiction and venue, the legal basis for the claim, timeliness and deadlines (AEDPA one-year limit for habeas), exhaustion and procedural default, verification and signature, certificate of service, record citations, exhibit references, personal identifiers that should be redacted, and internal inconsistencies (names, dates, amounts, case numbers).",
    "Answer with short markdown: a one-line summary, then bullets. Mark each finding IMPORTANT or CHECK. End with one line: Not legal advice."
  ].join(" ");
  function reviewMessages(text, ctx) {
    var head = (profileLine(ctx) ? profileLine(ctx) + "\n" : "") + "Filing text follows. Review it.\n\n";
    return [{ role: "system", content: SYSTEM }, { role: "user", content: head + text }];
  }

  /* Keep the prompt inside a sane size: models differ, but 48k characters is
     about 12k tokens and fits every model in the presets. */
  function clip(text, n) {
    var t = String(text || "");
    n = n || 48000;
    if (t.length <= n) return t;
    return t.slice(0, n) + "\n\n[Text trimmed at " + n + " characters.]";
  }

  root.FAI = {
    PROVIDERS: PROVIDERS, LEVELS: LEVELS, TASKS: TASKS,
    load: load, save: save, baseOf: baseOf, providerName: providerName, levelName: levelName,
    ready: ready, taskModel: taskModel, listModels: listModels, chat: chat, test: test,
    reviewMessages: reviewMessages, clip: clip, SYSTEM: SYSTEM
  };
})(window);
