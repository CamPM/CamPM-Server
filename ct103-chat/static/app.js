function olierr(m) {
  try { fetch("/api/clienterr", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ msg: m }) }); } catch (y) {}
}
window.addEventListener("error", function (e) { olierr("ERROR: " + e.message + " (line " + e.lineno + ") " + String(e.filename || "").split("/").pop() + (e.error && e.error.stack ? "\n" + String(e.error.stack).slice(0, 500) : "")); });
window.addEventListener("unhandledrejection", function (e) { olierr("PROMISE: " + String((e.reason && e.reason.message) || e.reason) + (e.reason && e.reason.stack ? "\n" + String(e.reason.stack).slice(0, 500) : "")); });
// OliBot chat page. Plain JavaScript, no build step. Edit freely.
// After editing, run: scripts/deploy-ct103-chat.sh ui   then reload the page.
const $ = (id) => document.getElementById(id);
let cid = "";
let EDIT = false;
let FBP = { on: 1, cloud: 0 };
let SP = {};
let PFT = "";
let HIST = [];   // messages of the open chat: {role, content}
let CFG = null;  // server defaults from /api/config
let ME = null;   // {user, groups, admin}
let LAST = 0;    // prompt tokens the model reported last time
const post = (b) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });

// ---- settings (saved in this browser only; the API key is stored here in plain text) ----
const DEFAULTS = { theme: "auto", accent: "", font: 16, thinking: "closed",
  source: "server", server: "", ep: "http://127.0.0.1:8080/v1", epmodel: "", epkey: "",
  temp: "", top_p: "", max_tokens: "", hist: "", rounds: "", ctxwin: "",
  sysmode: "default", systext: "", devram: "", devmodel: "", usemem: "yes" };
function loadSettings() {
  try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem("olibot") || "{}")); }
  catch (e) { return Object.assign({}, DEFAULTS); }
}
let S = loadSettings();
function saveSettings() { try { localStorage.setItem("olibot", JSON.stringify(S)); } catch (e) {} }
function applySettings() {
  const r = document.documentElement;
  if (S.theme === "auto") r.removeAttribute("data-theme"); else r.setAttribute("data-theme", S.theme);
  if (S.accent) r.style.setProperty("--acc", S.accent); else r.style.removeProperty("--acc");
  r.style.setProperty("--font", S.font + "px");
}
function showDev() { $("devbox").hidden = S.source !== "device"; }
function bind(id, parse) {
  const el = $(id);
  el.value = S[id];
  const h = () => {
    S[id] = parse ? parse(el.value) : el.value.trim();
    saveSettings(); applySettings(); showDev(); updateCtx();
  };
  el.addEventListener("change", h);
  if (el.tagName === "TEXTAREA" || el.type === "range" || el.type === "color") el.addEventListener("input", h);
}
function initSettings() {
  ["theme", "thinking", "source", "ep", "epmodel", "epkey", "temp", "top_p", "max_tokens",
   "hist", "rounds", "ctxwin", "sysmode", "systext", "accent", "devram", "devmodel", "usemem"].forEach((id) => bind(id));
  bind("font", Number);
  $("accent").value = S.accent || "#2563eb";
  $("accent-reset").onclick = () => { S.accent = ""; $("accent").value = "#2563eb"; saveSettings(); applySettings(); };
  $("eptest").onclick = () => refreshStatus(true);
  $("gear").onclick = () => goTo("menu");
  $("delegate").checked = !!S.delegate;
  $("delegate").onchange = () => { S.delegate = $("delegate").checked; saveSettings(); };
  showDev();
}
function params() {
  const p = {};
  const put = (k, v, f) => { const x = f(v); if (v !== "" && !isNaN(x)) p[k] = x; };
  put("temperature", S.temp, parseFloat);
  put("top_p", S.top_p, parseFloat);
  put("max_tokens", S.max_tokens, parseInt);
  put("history_chars", S.hist, parseInt);
  put("rounds", S.rounds, parseInt);
  return p;
}
function curPf() {
  if (S.source === "server") return SP[S.server] || {};
  return PRESETS.find((x) => String(x.id) === String(S.preset)) || {};
}
function pfOf(p) {
  if (p.t === "s") return SP[p.id] || {};
  return PRESETS.find((x) => "p:" + x.id === p.k) || {};
}
function pfParams(pf) {
  const p = params();
  if (pf.temp) p.temperature = parseFloat(pf.temp);
  if (pf.top_p) p.top_p = parseFloat(pf.top_p);
  if (pf.max_tokens) p.max_tokens = parseInt(pf.max_tokens);
  return p;
}
function pfApply(body, pf) {
  body.params = pfParams(pf);
  if (pf.sys) {
    if (body.system_mode === "default") body.system_mode = "append";
    body.system_text = (body.system_text ? body.system_text + "\n\n" : "") + pf.sys;
  }
}
function assertNoTools(cloud, body) {
  if (!cloud) return;
  const bad = body.tools || (body.messages || []).some((m) => m.role === "tool" || m.tool_calls);
  if (bad) { try { olierr("BLOCKED: a cloud model call carried tools"); } catch (e) {} throw new Error("blocked: a cloud model call carried tools"); }
}
function toolsFor(pf) {
  const t = (pf && pf.tools) || "";
  if (!t) return toolsOn();
  if (t === "-") return [];
  return t.split(",").filter((n) => TOOLS.some((x) => x.name === n));
}
function pfToolsUi(v) {
  const mode = v === "-" ? "none" : v ? "pick" : "inherit";
  $("pftmode").value = mode;
  const box = $("pftlist");
  box.innerHTML = "";
  box.hidden = mode !== "pick";
  const sel = v && v !== "-" ? v.split(",") : [];
  TOOLS.forEach((t) => {
    const row = el("label", "", "");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = t.name;
    cb.checked = sel.indexOf(t.name) >= 0;
    row.appendChild(cb);
    row.appendChild(el("span", t.name, ""));
    box.appendChild(row);
  });
}
function pfToolsVal() {
  const m = $("pftmode").value;
  if (m === "none") return "-";
  if (m !== "pick") return "";
  const a = Array.from($("pftlist").querySelectorAll("input")).filter((x) => x.checked).map((x) => x.value);
  return a.length ? a.join(",") : "-";
}
async function loadSP() { try { SP = await api("/api/serverprof"); } catch (e) { SP = {}; } }
function pfTarget() {
  let k = PFT;
  if (!k) {
    if (S.source === "server") { const cs = SERVERS.find((x) => x.id === S.server) || SERVERS[0]; k = cs ? "s:" + cs.id : ""; }
    else k = S.preset ? "p:" + S.preset : "";
  }
  if (!k) return null;
  const id = k.slice(2);
  if (k[0] === "s") { const s = SERVERS.find((x) => x.id === id); return { k: k, t: "s", id: id, label: s ? s.label : id, pf: SP[id] || {} }; }
  const p = PRESETS.find((x) => String(x.id) === id);
  return p ? { k: k, t: "p", id: id, label: p.name, pf: p } : null;
}
function pfFillWho() {
  const sel = $("pfwho");
  const tg = pfTarget();
  sel.innerHTML = "";
  SERVERS.forEach((s) => { const o = el("option", s.label + " (server)", ""); o.value = "s:" + s.id; sel.appendChild(o); });
  PRESETS.forEach((p) => { const o = el("option", p.name + " (preset)", ""); o.value = "p:" + p.id; sel.appendChild(o); });
  if (tg) sel.value = tg.k;
}
function pfLoadBox() {
  pfFillWho();
  const tg = pfTarget();
  const pf = tg ? tg.pf : {};
  const ok = !!tg;
  $("pfsys").value = pf.sys || "";
  $("pftemp").value = pf.temp || "";
  $("pftop").value = pf.top_p || "";
  $("pfmax").value = pf.max_tokens || "";
  pfToolsUi(pf.tools || "");
  $("pfsave").disabled = !ok;
  $("pfhint").textContent = tg ? "Editing the profile of: " + tg.label + ". Empty fields use Chat settings." : "Save this model as a preset first. Then it can have a profile.";
}
async function pfSave() {
  const body = { sys: $("pfsys").value, temp: $("pftemp").value, top_p: $("pftop").value, max_tokens: $("pfmax").value, tools: pfToolsVal() };
  const tg = pfTarget();
  if (!tg) { $("pfmsg").textContent = "Pick a model first."; return; }
  const url = tg.t === "s" ? "/api/serverprof/" + encodeURIComponent(tg.id) : "/api/presets/" + tg.id + "/settings";
  try {
    const r = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { let d = ""; try { d = (await r.json()).detail || ""; } catch (e) {} throw new Error(d || "HTTP " + r.status); }
    await loadSP();
    await loadPresets();
    pfLoadBox();
    try { renderGuests(); } catch (e) {}
    $("pfmsg").textContent = "Saved.";
  } catch (e) { $("pfmsg").textContent = "Could not save: " + e.message; }
}
function initProfile() {
  $("pfsave").onclick = pfSave;
  $("sec-browser").addEventListener("toggle", () => { if ($("sec-browser").open) renderBrowserScreen(); });
  $("pftmode").onchange = () => { $("pftlist").hidden = $("pftmode").value !== "pick"; };
  $("pfwho").onchange = () => { PFT = $("pfwho").value; $("pfmsg").textContent = ""; pfLoadBox(); };
  loadSP().then(() => { pfLoadBox(); try { renderGuests(); } catch (e) {} });
}
function sysFor(base) {
  const t = (S.sysmode === "default" ? "" : S.systext || "").trim();
  if (t && S.sysmode === "replace") return t;
  if (t && S.sysmode === "append") return base + "\n\n" + t;
  return base;
}

// ---- server calls ----
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

// ---- context meter (an estimate: about 3.5 characters per token) ----
const estTok = (chars) => Math.ceil(chars / 3.5);
function pushHist(role, content) { HIST.push({ role: role, content: content }); GT.push({ who: role === "user" ? "Admin" : curLabel(), text: content }); updateCtx(); }
function updateCtx() {
  const c = CFG || { system_prompt: "", history_chars: 9000, context_tokens: 5000 };
  const limit = parseInt(S.hist) || c.history_chars;
  let chars = sysFor(c.system_prompt).length + $("t").value.length + (S.usemem === "no" || isCloud() ? 0 : MEMC) + (isCloud() ? 0 : SUMC);
  let used = 0;
  for (let i = HIST.length - 1; i >= 0; i--) {
    used += HIST[i].content.length;
    if (used > limit) break;
    chars += HIST[i].content.length;
  }
  const tok = estTok(chars) + (ME && ME.admin && !isCloud() ? 250 : 0);
  const budget = parseInt(S.ctxwin) || (S.source === "device" ? 4096 : c.context_tokens);
  const f = $("ctxfill");
  f.style.width = Math.min(100, Math.round((tok / budget) * 100)) + "%";
  f.className = tok > budget ? "bad" : tok > budget * 0.8 ? "warn" : "";
  $("ctxtxt").textContent = "About " + tok + " of " + budget + " tokens" +
    (LAST ? " | last " + LAST : "") + lastBy();
}

// ---- rendering ----
function add(cls, text, reason, who, mid, rating) {
  document.querySelectorAll(".lb").forEach((x) => x.remove());
  const d = document.createElement("div");
  d.className = "m " + cls;
  d.textContent = text;
  if (who) { const l = document.createElement("div"); l.className = "gl"; l.textContent = who; d.insertBefore(l, d.firstChild); d.classList.add("g" + gcol(who)); }
  if (reason) {
    const x = document.createElement("details");
    x.open = S.thinking === "open";
    const s = document.createElement("summary");
    s.textContent = "Thinking";
    x.appendChild(s);
    const p = document.createElement("div");
    p.textContent = reason;
    x.appendChild(p);
    d.appendChild(x);
  }
  if (mid && cls === "a") {
    const fb = document.createElement("div");
    fb.className = "fb";
    const note = document.createElement("span");
    const mk = (label, val) => {
      const b = document.createElement("button");
      b.textContent = label;
      if (rating === val) b.classList.add("on");
      b.onclick = async () => {
        const nv = b.classList.contains("on") ? 0 : val;
        try {
          const r = await api("/api/feedback", post({ msg_id: mid, rating: nv, cloud: isCloud() }));
          fb.querySelectorAll("button").forEach((x) => x.classList.remove("on"));
          if (r.logged && nv) b.classList.add("on");
          note.textContent = r.logged ? "" : "Not saved (feedback is off)";
        } catch (e) { note.textContent = "Could not save"; }
      };
      fb.appendChild(b);
    };
    mk("Like", 1);
    mk("Dislike", -1);
    fb.appendChild(note);
    d.appendChild(fb);
  }
  $("log").appendChild(d);
  $("log").scrollTop = 1e9;
  return d;
}
async function list() {
  const c = await api("/api/chats");
  const s = $("chats");
  s.innerHTML = "";
  const o = document.createElement("option");
  o.value = "";
  o.textContent = "New chat";
  s.appendChild(o);
  c.forEach((x) => {
    const e = document.createElement("option");
    e.value = x.id;
    e.textContent = x.title;
    s.appendChild(e);
  });
  s.value = cid;
}
async function load(id) {
  EDIT = false;
  QUEUE = [];
  cid = id;
  HIST = [];
  $("log").innerHTML = "";
  if (id) {
    const m = await api("/api/chats/" + id);
    GT = []; GT_CID = id; TS = {};
    m.forEach((x) => { add(x.role === "user" ? "u" : "a", x.content, x.reasoning, x.model || "", x.id, x.rating); HIST.push({ role: x.role, content: x.content }); GT.push({ who: x.role === "user" ? "Admin" : (x.model || "Assistant"), text: x.content }); });
  }
  try { teamUi(); } catch (e) {}
  updateCtx();
  lastBar();
  refreshMem();
}

// ---- device model (any OpenAI-style endpoint the browser can reach) ----
function addrSpace(url) {
  let h = "";
  try { h = new URL(url).hostname; } catch (e) { return null; }
  if (h === "localhost" || h === "127.0.0.1" || h === "[::1]" || h.endsWith(".localhost")) return "loopback";
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(h) || h.endsWith(".local")) return "local";
  return null;
}
const BROWSER_EP = "browser://this-device";
async function browserFetch(path, opts) {
  const J = (o, st) => new Response(JSON.stringify(o), { status: st || 200, headers: { "Content-Type": "application/json" } });
  const E = await import("/static/engine.js");
  if (path === "/models") return J({ data: [{ id: E.state.url || "no model loaded" }] });
  if (!E.state.ready && S.bmurl) { try { await E.load(S.bmurl, 4096); } catch (e) {} }
  if (!E.state.ready) return J({ error: "model not loaded" }, 503);
  try { mark("reply"); ev("reply start"); const rr = J(await E.chat(JSON.parse(opts.body))); mark(""); ev("reply done"); return rr; }
  catch (e) { mark(""); ev("reply error " + String((e && e.message) || e)); return J({ error: String((e && e.message) || e) }, 500); }
}
async function devFetch(path, opts) {
  if (S.ep === BROWSER_EP) return browserFetch(path, opts);
  const url = S.ep.replace(/\/+$/, "") + path;
  const o = Object.assign({}, opts);
  o.headers = Object.assign({ "Content-Type": "application/json" }, o.headers || {});
  if (S.epkey) o.headers["Authorization"] = "Bearer " + S.epkey;
  const sp = addrSpace(url);
  if (sp) o.targetAddressSpace = sp;
  return fetch(url, o);
}
async function testEndpoint() {
  const out = $("epstatus");
  out.textContent = "testing...";
  try {
    const r = await devFetch("/models");
    const txt = await r.text();
    let ids = "";
    try { ids = (JSON.parse(txt).data || []).map((x) => x.id).slice(0, 3).join(", "); } catch (e) {}
    out.textContent = r.ok ? "Model list OK: " + ids : "Model list: HTTP " + r.status + " " + txt.slice(0, 160);
    if (S.epmodel) {
      const r2 = await devFetch("/chat/completions", { method: "POST", body: JSON.stringify({ model: S.epmodel, max_tokens: 5, messages: [{ role: "user", content: "Say hi." }] }) });
      const t2 = await r2.text();
      out.textContent += "\nChat test: " + (r2.ok ? "OK" : "HTTP " + r2.status + " " + t2.slice(0, 200));
    } else { out.textContent += "\nType a model name to also test a chat message."; }
  } catch (e) {
    out.textContent = "Could not connect: " + String((e && e.message) || e) + ". Likely causes: wrong address, the browser blocked the call (CORS or https to http), or the server is off.";
  }
}
var PROV = {
  gemini: { ep: "https://generativelanguage.googleapis.com/v1beta/openai", model: "gemini-2.5-flash" },
  openai: { ep: "https://api.openai.com/v1", model: "gpt-4o-mini" },
  openrouter: { ep: "https://openrouter.ai/api/v1", model: "" }
};
function usageStore() { try { return JSON.parse(localStorage.getItem("olibot_usage") || "{}"); } catch (e) { return {}; } }
function addUsage(key, u) {
  if (!u) return;
  const m = usageStore();
  const x = m[key] || { i: 0, o: 0, n: 0 };
  x.i += u.prompt_tokens || 0; x.o += u.completion_tokens || 0; x.n += 1;
  m[key] = x;
  try { localStorage.setItem("olibot_usage", JSON.stringify(m)); } catch (e) {}
  showUsage();
}
function showUsage() {
  const x = usageStore()[S.preset ? "p:" + S.preset : "main"];
  $("usagetxt").textContent = x ? "Used on this device: " + x.n + " replies, " + x.i + " tokens in, " + x.o + " tokens out. Provider limits are not shown here; check the provider dashboard." : "No usage counted yet for this model.";
}
function splitThink(c) {
  const m = c.match(/<think>([\s\S]*?)<\/think>/);
  return m ? { content: c.replace(m[0], "").trim(), reasoning: m[1].trim() } : { content: c, reasoning: "" };
}
async function sendDevice(t, st) {
  const c = CFG || (CFG = await api("/api/config"));
  let tools = [];
  const cloud = isCloud();
  if (!cloud) { try { const on = toolsFor(curPf()); tools = (await api("/api/tools")).filter((x) => on.indexOf(x.function.name) >= 0); } catch (e) {} }
  const sv = await api("/api/chat/save", post({ chat_id: cid, role: "user", content: t }));
  cid = sv.chat_id;
  const ctx = await api("/api/context", post({ chat_id: cid, params: params(), system_mode: S.sysmode,
    system_text: S.sysmode === "default" ? "" : S.systext, memory: S.usemem !== "no", cloud: cloud, tools: cloud ? [] : toolsFor(curPf()), kind: cloud ? "cloud" : S.ep === BROWSER_EP ? "browser" : "device" }));
  const msgs = ctx.messages;
  if (curPf().sys && msgs[0] && msgs[0].role === "system") msgs[0].content += "\n\n" + curPf().sys;
  const reasoning = [];
  const rounds = parseInt(S.rounds) || c.max_rounds;
  for (let rnd = 0; rnd < rounds; rnd++) {
    st.textContent = "thinking on your device (round " + (rnd + 1) + ")";
    const body = { messages: msgs, max_tokens: parseInt(S.max_tokens) || c.max_tokens };
    if (S.epmodel) body.model = S.epmodel;
    if (S.temp !== "" && !isNaN(parseFloat(S.temp))) body.temperature = parseFloat(S.temp);
    if (S.top_p !== "" && !isNaN(parseFloat(S.top_p))) body.top_p = parseFloat(S.top_p);
    if (tools.length) body.tools = tools;
    const pf = curPf();
    if (pf.temp) body.temperature = parseFloat(pf.temp);
    if (pf.top_p) body.top_p = parseFloat(pf.top_p);
    if (pf.max_tokens) body.max_tokens = parseInt(pf.max_tokens);
    assertNoTools(cloud, body);
    const r = await devFetch("/chat/completions", { method: "POST", body: JSON.stringify(body) });
    if (!r.ok) throw new Error("device model HTTP " + r.status);
    const d = await r.json();
    if (d.usage && d.usage.prompt_tokens) { LAST = d.usage.prompt_tokens; }
    addUsage(S.preset ? "p:" + S.preset : "main", d.usage);
    const m = d.choices[0].message;
    if (m.reasoning_content) reasoning.push(m.reasoning_content);
    const calls = m.tool_calls || [];
    if (calls.length && tools.length) {
      msgs.push({ role: "assistant", content: m.content || "", tool_calls: calls });
      for (const tc of calls) {
        let args = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch (e) {}
        st.textContent = "Calling " + tc.function.name + " " + JSON.stringify(args);
        let out = "";
        try {
          const res = await api("/api/tools/call", post({ name: tc.function.name, arguments: args }));
          out = res.result;
        } catch (e) { out = "tool error: " + e.message; }
        msgs.push({ role: "tool", tool_call_id: tc.id || "", content: out });
      }
      continue;
    }
    const sp = splitThink((m.content || "").trim());
    if (sp.reasoning) reasoning.push(sp.reasoning);
    return { content: sp.content, reasoning: reasoning.join("\n\n") };
  }
  return { content: "(stopped after " + rounds + " tool rounds)", reasoning: reasoning.join("\n\n") };
}
async function runDevice(t, st) {
  let out;
  try { out = await sendDevice(t, st); }
  catch (e) { st.textContent = "Device model failed: " + e.message + ". Check Settings, then Test connection."; return; }
  const reply = out.content || "(no answer: the model used its whole output limit while thinking)";
  await api("/api/chat/save", post({ chat_id: cid, role: "assistant", content: reply, reasoning: out.reasoning, model: curLabel() }));
  st.remove();
  add("a", reply, out.reasoning, guestList().length ? curLabel() : "");
  pushHist("user", t);
  pushHist("assistant", reply);
}

// ---- server model (queued on the server) ----
async function runServer(t, st, imgs) {
  const body = { chat_id: cid, text: t, images: imgs || [], server: S.server || "", tools: toolsFor(curPf()), guests: guestList().map((x) => x.label), params: params(), system_mode: S.sysmode,
                 system_text: S.sysmode === "default" ? "" : S.systext, memory: S.usemem !== "no" };
  pfApply(body, curPf());
  const r = await fetch("/api/chat", post(body));
  if (!r.ok) throw new Error(r.status);
  const rd = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (line.indexOf("data: ") !== 0) continue;
      const e = JSON.parse(line.slice(6));
      if (e.type === "chat") cid = e.chat_id;
      else if (e.type === "queued") st.textContent = "Waiting in line, position " + e.position;
      else if (e.type === "status") st.textContent = e.text;
      else if (e.type === "tool") st.textContent = "Calling " + e.name + " " + JSON.stringify(e.args);
      else if (e.type === "done") {
        st.remove();
        add("a", e.content, e.reasoning, guestList().length ? curLabel() : "", e.mid);
        if (e.prompt_tokens) LAST = e.prompt_tokens;
        pushHist("user", t);
        pushHist("assistant", e.content);
      }
    }
  }
}

// ---- sending ----
async function send() {
  const typed = $("t").value.trim();
  if (!typed && !ATT) return;
  if (EDIT && cid) {
    EDIT = false;
    try { await api("/api/chats/" + cid + "/trim", post({})); await load(cid); }
    catch (x) { alert("Could not replace the last message (" + x.message + ")."); return; }
  }
  if (cid !== GT_CID) { GT = []; TS = {}; }
  if (CONT) CONT.hidden = true;
  const att = ATT; ATT = null; attShow();
  let t = typed || (att && att.kind === "image" ? "What is in this image?" : "Please read this file.");
  if (att && att.kind === "text") t += "\n\n[File: " + att.name + "]\n" + att.text;
  const imgs = att && att.kind === "image" ? [att.data] : [];
  $("t").value = "";
  $("go").disabled = true;
  add("u", (typed || t.split("\n")[0]) + (att ? "\n[attached: " + att.name + "]" : ""));
  const st = add("a", "...");
  try {
    if (S.source === "device") await runDevice(t, st); else await runServer(t, st, imgs);
  } catch (x) {
    st.textContent = "Connection lost. Reload the page. The reply is saved if it finished.";
  }
  GT_CID = cid;
  try { const gl = guestList(); if (gl.length && cid && !st.isConnected) await runTeam(gl, 1); } catch (x) {}
  teamUi();
  $("go").disabled = false;
  lastBar();
  updateCtx();
  refreshMem();
  setTimeout(refreshMem, 30000);
  await list();
}

// ---- device setup wizard ----
function detect() {
  const ua = navigator.userAgent;
  let os = "unknown";
  if (/Android/i.test(ua)) os = "android";
  else if (/iPhone|iPod/i.test(ua)) os = "iphone";
  else if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) os = "ipad";
  else if (/Windows/i.test(ua)) os = "windows";
  else if (/Mac/i.test(ua)) os = "mac";
  else if (/Linux/i.test(ua)) os = "linux";
  return { os: os, ram: navigator.deviceMemory || 0, cores: navigator.hardwareConcurrency || 0, webgpu: !!navigator.gpu };
}
function initSetup() {
  const d = detect();
  const names = { android: "Android", iphone: "iPhone", ipad: "iPad", windows: "Windows", mac: "Mac", linux: "Linux" };
  $("devinfo").textContent = "Detected: " + (names[d.os] || "unknown device") +
    (d.cores ? ", " + d.cores + " CPU threads" : "") +
    (d.ram ? ", the browser reports about " + d.ram + " GB RAM (it caps at 8)" : "") +
    (d.webgpu ? ", WebGPU available" : ", no WebGPU");
  $("setup-android").hidden = d.os !== "android";
  $("setup-ios").hidden = !(d.os === "iphone" || d.os === "ipad");
  $("setup-other").hidden = d.os === "android" || d.os === "iphone" || d.os === "ipad";
    $("mkcmd").onclick = makeCommand;
  $("copycmd").onclick = copyCommand;
  $("usephone").onclick = () => {
    S.source = "device"; S.ep = "http://127.0.0.1:8080/v1"; saveSettings();
    $("source").value = "device"; $("ep").value = S.ep;
    showDev(); updateCtx();
    goTo("models");
    refreshStatus(true);
  };
}
async function makeCommand() {
  const repo = $("hfrepo").value.trim();
  const file = $("hffile").value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(repo) || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.gguf$/.test(file)) {
    $("cmdmsg").textContent = "Check the names. The repo looks like owner/name. The file must end in .gguf.";
    return;
  }
  try {
    const r = await fetch("/api/setup/termux?repo=" + encodeURIComponent(repo) + "&file=" + encodeURIComponent(file));
    if (!r.ok) throw new Error(r.status);
    const script = (await r.text()).replace(/\n+$/, "");
    $("cmd").value = "cat > \"$HOME/olibot-setup.sh\" <<'OLIBOT_EOF'\n" + script + "\nOLIBOT_EOF\nbash \"$HOME/olibot-setup.sh\"\n";
    $("cmdmsg").textContent = "Ready. Press Copy, then paste it into Termux.";
  } catch (e) { $("cmdmsg").textContent = "Could not make the command: " + e.message; }
}
async function copyCommand() {
  const v = $("cmd").value;
  if (!v) return;
  try { await navigator.clipboard.writeText(v); $("cmdmsg").textContent = "Copied. Open Termux and paste."; }
  catch (e) { $("cmd").select(); $("cmdmsg").textContent = "Could not copy by itself. The text is selected, so use your phone's Copy."; }
}

// ---- model browser (Hugging Face, through our server) ----
const GB = 1024 * 1024 * 1024;
function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function limitMb() {
  const L = (CFG && CFG.device_limits) || {};
  const os = detect().os;
  if (os === "android") {
    const ram = parseFloat(S.devram) || 0;
    return ram ? Math.round(ram * 1024 * (L.native_fraction || 0.5)) : 0;
  }
  if (os === "iphone" || os === "ipad") return L.ios_browser_mb || 1500;
  return L.desktop_browser_mb || 4000;
}
function fitLabel(bytes) {
  const lim = limitMb();
  if (!lim) return "enter your RAM above to see the fit";
  const mb = bytes / 1048576;
  if (mb <= lim) return "fits";
  if (mb <= lim * 1.3) return "tight";
  return "too big";
}
async function hfSearch() {
  $("hfmsg").textContent = "searching...";
  $("hfresults").innerHTML = "";
  $("hffiles").innerHTML = "";
  try {
    const res = await api("/api/hf/search?q=" + encodeURIComponent($("hfq").value.trim()) + "&sort=" + $("hfsort").value);
    $("hfmsg").textContent = res.length ? "Tap a model to see its files." : "No GGUF models found.";
    res.forEach((m) => {
      const b = el("button", m.id + "  |  " + m.downloads + " downloads" + (m.gated ? "  |  needs login" : ""), "row");
      b.onclick = () => hfFiles(m);
      $("hfresults").appendChild(b);
    });
  } catch (e) {
    $("hfmsg").textContent = "Search failed (" + e.message + "). The server may not reach Hugging Face.";
  }
}
async function hfFiles(m) {
  $("hffiles").innerHTML = "";
  if (m.gated) { $("hfmsg").textContent = "This model needs a Hugging Face login, which is not supported yet."; return; }
  $("hfmsg").textContent = "loading files...";
  try {
    const info = await api("/api/hf/files?repo=" + encodeURIComponent(m.id));
    if (info.gated) {
      $("hfmsg").textContent = m.id + " needs a Hugging Face login, which is not supported yet. Try a community copy of the same model.";
      return;
    }
    const usable = info.files.filter((f) => !f.mmproj);
    $("hfmsg").textContent = usable.length ? m.id + ": choose a file" : "No usable GGUF files in " + m.id + ".";
    usable.forEach((f) => {
      const fit = fitLabel(f.size);
      const label = (f.quant || "?") + "  |  " + (f.size ? (f.size / GB).toFixed(2) + " GB" : "size unknown") +
        "  |  " + (f.split ? "split file, not supported yet" : fit);
      const b = el("button", label, "row" + (f.split || fit === "too big" ? " dim" : ""));
      b.disabled = f.split;
      b.onclick = () => pickModel(m.id, f);
      $("hffiles").appendChild(b);
    });
  } catch (e) {
    $("hfmsg").textContent = "Could not list files (" + e.message + ").";
  }
}
function pickModel(repo, f) {
  $("hfrepo").value = repo;
  $("hffile").value = f.name;
  $("picked").textContent = "Selected: " + repo + " / " + f.name + (f.size ? " (" + (f.size / GB).toFixed(2) + " GB)" : "");
  pickCheck(repo, f);
}
function renderRecommended() {
  const rec = (CFG && CFG.recommended) || [];
  $("hfrec").innerHTML = "";
  $("hfrecbox").hidden = !rec.length;
  rec.forEach((r) => {
    const b = el("button", r.repo + (r.note ? "  |  " + r.note : ""), "row");
    b.onclick = () => hfFiles({ id: r.repo, gated: false });
    $("hfrec").appendChild(b);
  });
}
function initBrowser() {
  const d = detect();
  $("devram").placeholder = d.ram ? "browser says " + d.ram + " (it caps at 8)" : "e.g. 12";
  $("hfgo").onclick = hfSearch;
  $("hfq").onkeydown = (e) => { if (e.key === "Enter") hfSearch(); };
}

// ---- menu screens and model status ----
const SCREENS = ["menu", "models", "chat", "look", "memory", "admin"];
const PARENT = { menu: "", models: "menu", chat: "menu", prompt: "menu", look: "menu", memory: "menu", admin: "menu" };
const STAT = { server: { state: "unknown", text: "checking" }, device: { state: "unknown", text: "not checked" } };
let DEVNAME = "";
let DEVMODEL = "";
function goTo(n) { location.hash = n; }
function route() {
  try { $("morebox").style.display = "none"; $("qmore").open = false; } catch (e) {}
  const h = location.hash.replace("#", "");
  const open = SCREENS.indexOf(h) >= 0;
  $("menu").hidden = !open;
  SCREENS.forEach((n) => { $("scr-" + n).hidden = n !== h; });
  document.body.classList.toggle("noscroll", open);
  if (open) {
    renderCards();
    if (h === "models") { refreshStatus(false); }
    if (h === "chat") { pfLoadBox(); loadPresets(); }
    if (h === "memory") loadMemory();
    if (h === "browser") renderBrowserScreen();
    if (h === "admin") { renderAdmin(); loadAdminFb(); }
  }
}
let SERVERS = [];
function fillServers() {
  const sel = $("serversel");
  sel.innerHTML = "";
  SERVERS.forEach((s) => { const o = el("option", s.label + (s.ok ? "" : " (not reachable)"), ""); o.value = s.id; sel.appendChild(o); });
  const cur = SERVERS.find((s) => s.id === S.server) || SERVERS[0];
  if (cur) sel.value = cur.id;
}
async function refreshStatus(force) {
  try {
    const r = await api("/api/model/status");
    SERVERS = r.servers || [];
    const cur = SERVERS.find((s) => s.id === S.server) || SERVERS[0] || { ok: r.ok, model: r.model, label: "" };
    fillServers();
    STAT.server = { state: cur.ok ? "ok" : "bad", text: cur.ok ? "ready" : "not reachable", model: cur.model, label: cur.label };
  } catch (e) {
    STAT.server = { state: "bad", text: "not reachable" };
  }
  if (S.ep === BROWSER_EP && (S.source === "device" || force)) { await browserStatus(); return; }
  if (S.source === "device" || force) {
    $("epstatus").textContent = "checking...";
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 4000);
      const r = await devFetch("/models", { signal: ctl.signal });
      clearTimeout(timer);
      const d = await r.json();
      DEVNAME = ((d.data || [])[0] || {}).id || "";
      STAT.device = r.ok ? { state: "ok", text: "connected" } : { state: "bad", text: "answered HTTP " + r.status };
      $("epstatus").textContent = r.ok ? "connected" + (DEVNAME ? ": " + DEVNAME : "") :
        "reached it, but it answered HTTP " + r.status + (r.status === 401 ? " (check the API key)" : "");
    } catch (e) {
      STAT.device = { state: "bad", text: "not reachable" };
      $("epstatus").textContent = "could not connect. Is the model running? Is the address right? The browser may have blocked it, or the model server may not allow this site (CORS).";
    }
  }
  renderCards();
}
function renderCards() {
  const own = S.source === "device";
  const sv = STAT.server;
  const dv = STAT.device;
  $("card-server").className = "card" + (own ? "" : " on");
  $("card-device").className = "card" + (own ? " on" : "");
  $("st-server").textContent = sv.text;
  $("st-server").className = "pill " + sv.state;
  $("st-device").textContent = dv.text;
  $("st-device").className = "pill " + dv.state;
  $("bloadbox").hidden = !(own && S.ep === BROWSER_EP);
  $("sub-server").textContent = (sv.label || (CFG ? CFG.server_label : "Homelab server")) + (sv.model ? " | " + sv.model : "");
  $("sub-device").textContent = (DEVNAME ? DEVNAME + " | " : "") + (S.ep || "no address set") + (own && isCloud() ? " | outside your network: tools and memory are off" : "");
  const act = own ? dv : sv;
  $("dot").className = "dot " + act.state;
  const label = own ? (isCloud() ? "Cloud model" : "My model") + (DEVNAME ? ": " + DEVNAME : "") + " | " + dv.text + (isCloud() ? " | tools and memory off" : "") : (sv.label || "Server model") + " | " + sv.text;
  $("chiptxt").textContent = label;
  $("menu-model-sub").textContent = label;
}
function setSource(src) {
  S.source = src;
  saveSettings();
  $("source").value = src;
  showDev();
  updateCtx();
  refreshStatus(src === "device");
}
function lookupRam() {
  const m = ($("devmodel").value || DEVMODEL || "").trim();
  if (!m) { $("ramhint").textContent = "Type your phone model first, for example Galaxy S25."; return; }
  const url = ((CFG && CFG.search_url) || "https://duckduckgo.com/?q={q}").replace("{q}", encodeURIComponent(m + " RAM specs"));
  window.open(url, "_blank", "noopener");
  $("ramhint").textContent = "Find the RAM number (for example 12 GB) and type it above. It only changes the fit labels.";
}
async function readModel() {
  try {
    if (navigator.userAgentData && navigator.userAgentData.getHighEntropyValues) {
      const v = await navigator.userAgentData.getHighEntropyValues(["model"]);
      DEVMODEL = v.model || "";
    }
  } catch (e) {}
  if (DEVMODEL && !S.devmodel) { S.devmodel = DEVMODEL; $("devmodel").value = DEVMODEL; saveSettings(); }
}
async function pickCheck(repo, f) {
  $("hfmsg").textContent = "checking that this file can be downloaded...";
  let st = "ok";
  try {
    st = (await api("/api/hf/check?repo=" + encodeURIComponent(repo) + "&file=" + encodeURIComponent(f.name))).state;
  } catch (e) { st = "error"; }
  if (st === "login") {
    $("picked").textContent = "";
    $("hfmsg").textContent = "This file needs a Hugging Face login, which is not supported yet. Try a community copy of the same model.";
    return;
  }
  if (st === "missing") { $("hfmsg").textContent = "Hugging Face could not find this file."; return; }
  $("hfmsg").textContent = "Selected.";
  showWhere(repo, f);
}
function showBrowserRun(repo, f) {
  const fit = fitLabel(f.size);
  const gb = f.size ? (f.size / GB).toFixed(2) + " GB" : "unknown size";
  $("brun").hidden = false;
  $("brtitle").textContent = "Run in this browser: " + repo + " / " + f.name;
  $("brbar").hidden = true;
  $("brbar").value = 0;
  $("brgo").hidden = false;
  $("brgo").disabled = false;
  if (fit === "too big") {
    $("brmsg").textContent = "This file is " + gb + ". It is too big for this device. Pick a smaller one.";
    $("brgo").hidden = true;
    return;
  }
  $("brmsg").textContent = "Size " + gb + " (" + fit + "). It downloads once and stays on this device. Use Wi-Fi.";
  $("brgo").onclick = () => runInBrowser(repo, f);
}
async function runInBrowser(repo, f) {
  const url = "https://huggingface.co/" + repo + "/resolve/main/" + f.name.split("/").map(encodeURIComponent).join("/");
  $("brgo").disabled = true;
  $("brbar").hidden = false;
  $("brmsg").textContent = "Downloading. Keep this page open.";
  try {
    const E = await import("/static/engine.js");
    mark("load"); ev("load start " + url.split("/").pop());
    await E.load(url, 4096, (pct) => { $("brbar").value = pct; $("brmsg").textContent = "Downloading " + pct + "%. Keep this page open."; });
    mark(""); ev("load done");
    S.bmurl = url; S.source = "device"; S.ep = BROWSER_EP; S.epmodel = "";
    saveSettings();
    $("source").value = "device"; $("ep").value = S.ep;
    showDev();
    try { refreshStatus(true); } catch (e) {}
    $("brmsg").textContent = "Ready. Your chats now use this model, inside this browser.";
    await autoBrowserPreset(url, f.name);
    try { renderBrowserScreen(); } catch (e) {}
  } catch (e) {
    mark(""); ev("load failed");
    $("brmsg").textContent = "Failed: " + String((e && e.message) || e);
    $("brgo").disabled = false;
  }
}
function readLog() { try { return JSON.parse(localStorage.getItem("olibot_log") || "[]"); } catch (e) { return []; } }
function ev(t) { try { const a = readLog(); a.push({ t: Date.now(), e: t }); localStorage.setItem("olibot_log", JSON.stringify(a.slice(-40))); } catch (e) {} }
function mark(v) { try { localStorage.setItem("olibot_mark", v); } catch (e) {} }
let PENDING = null;
function showWhere(repo, f) {
  PENDING = { repo: repo, f: f };
  const os = detect().os;
  const ios = os === "iphone" || os === "ipad";
  $("wherebox").hidden = false;
  $("wtitle").textContent = repo + " / " + f.name;
  $("wterm").disabled = ios;
  $("wmsg").textContent = ios ? "Terminal servers are not available on iPhone or iPad. Browser models may not work here: in our tests the page closed itself within 30 seconds of loading a model." : "";
  $("wbrowser").onclick = () => { showBrowserRun(PENDING.repo, PENDING.f); openSec("sec-browser"); };
  $("wterm").onclick = async () => { $("hfrepo").value = PENDING.repo; $("hffile").value = PENDING.f.name; await makeCommand(); openSec("sec-setup"); };
}
async function loadFromList(url) {
  $("bm-hint").textContent = "Loading...";
  try {
    const E = await import("/static/engine.js");
    mark("load"); ev("load start (list) " + url.split("/").pop());
    await E.load(url, 4096, (pct) => { $("bm-hint").textContent = "Loading " + pct + "%. Keep this page open."; });
    mark(""); ev("load done");
    S.bmurl = url; S.source = "device"; S.ep = BROWSER_EP; S.epmodel = "";
    saveSettings(); showDev();
    await autoBrowserPreset(url, decodeURIComponent(url.split("/").pop()));
  } catch (e) { mark(""); ev("load failed"); $("bm-hint").textContent = "Failed: " + String((e && e.message) || e); return; }
  renderBrowserScreen(); refreshStatus(true);
}
async function renderBrowserScreen() {
  const E = await import("/static/engine.js");
  $("bm-now").textContent = E.state.ready ? "Loaded: " + decodeURIComponent(E.state.url.split("/").pop()) : (E.state.loading ? "Loading " + E.state.pct + "%" : "Nothing is loaded.");
  $("bm-unload").disabled = !E.state.ready;
  { const os = detect().os; $("bm-ios").hidden = !(os === "iphone" || os === "ipad"); }
  const box = $("bm-list");
  box.innerHTML = "";
  $("bm-hint").textContent = "checking...";
  let items = [];
  try { items = await E.list(); $("bm-hint").textContent = items.length ? "" : "No models are saved on this device yet."; }
  catch (e) { $("bm-hint").textContent = "Could not read the list: " + String((e && e.message) || e); }
  items.forEach((it) => {
    const on = E.state.url === it.url;
    const done = !it.total || it.size >= it.total;
    const row = el("div", "", "box");
    row.appendChild(el("b", decodeURIComponent(it.url.split("/").pop()), ""));
    row.appendChild(el("p", (it.size / GB).toFixed(2) + " GB" + (done ? "" : " (incomplete)") + (on ? " | loaded" : ""), "hint"));
    const lb = el("button", on ? "Loaded" : "Load", "");
    lb.disabled = on || E.state.loading;
    lb.onclick = () => loadFromList(it.url);
    const db = el("button", "Delete", "");
    db.onclick = async () => {
      if (!confirm("Delete this model from this device?")) return;
      try { await E.remove(it.url); ev("deleted " + it.url.split("/").pop()); } catch (e) {}
      renderBrowserScreen(); refreshStatus(true);
    };
    row.appendChild(lb); row.appendChild(db);
    box.appendChild(row);
  });
  const lg = readLog();
  $("bm-log").textContent = lg.map((x) => new Date(x.t).toLocaleTimeString() + "  " + x.e).join("\n");
  const bad = lg.filter((x) => x.e.indexOf("PAGE RESTARTED") === 0).pop();
  $("bm-flag").textContent = bad ? "The page restarted by itself at " + new Date(bad.t).toLocaleTimeString() + ". " + bad.e : "No unexpected restart recorded.";
}
function openSec(id) {
  const d = document.getElementById(id);
  if (!d) return;
  d.open = true;
  try { d.scrollIntoView({ block: "start" }); } catch (e) {}
}
let PRESETS = [];
function keyStore() { try { return JSON.parse(localStorage.getItem("olibot_keys") || "{}"); } catch (e) { return {}; } }
function setKey(id, k) {
  const m = keyStore();
  if (k) m[id] = k; else delete m[id];
  try { localStorage.setItem("olibot_keys", JSON.stringify(m)); } catch (e) {}
}
async function loadPresets() {
  try { PRESETS = await api("/api/presets"); } catch (e) { PRESETS = []; }
  const sel = $("presetsel");
  sel.innerHTML = "";
  const o0 = el("option", "(not saved as a preset)", "");
  o0.value = "";
  sel.appendChild(o0);
  PRESETS.forEach((p) => {
    const o = el("option", p.name + (p.kind === "browser" ? " (in this browser)" : ""), "");
    o.value = String(p.id);
    sel.appendChild(o);
  });
  sel.value = PRESETS.some((p) => String(p.id) === String(S.preset)) ? String(S.preset) : "";
}
function pickPreset() {
  const id = $("presetsel").value;
  S.preset = id;
  const p = PRESETS.find((x) => String(x.id) === id);
  if (p) {
    S.ep = p.kind === "browser" ? BROWSER_EP : p.address;
    if (p.kind === "browser") S.bmurl = p.bmurl;
    S.epmodel = p.model || "";
    S.epkey = keyStore()[p.id] || "";
    $("presetname").value = p.name;
  }
  $("ep").value = S.ep; $("epmodel").value = S.epmodel; $("epkey").value = S.epkey;
  PFT = "";
  pfLoadBox();
  saveSettings(); updateCtx(); refreshStatus(true);
}
async function savePreset(update) {
  const browser = S.ep === BROWSER_EP;
  const name = ($("presetname").value || "").trim();
  if (!name) { $("presetmsg").textContent = "Type a name for the preset first."; return; }
  if (update && !S.preset) { $("presetmsg").textContent = "Pick a preset to update, or use Save as new."; return; }
  const body = { name: name, kind: browser ? "browser" : "endpoint", address: browser ? "" : $("ep").value.trim(),
                 model: $("epmodel").value.trim(), bmurl: browser ? (S.bmurl || "") : "" };
  if (update) body.id = parseInt(S.preset);
  try {
    const r = await api("/api/presets", post(body));
    S.preset = String(r.id);
    setKey(r.id, $("epkey").value);
    saveSettings();
    await loadPresets();
    $("presetmsg").textContent = "Saved. The API key stays in this browser only.";
  } catch (e) { $("presetmsg").textContent = "Could not save: " + e.message; }
}
async function delPreset() {
  if (!S.preset) { $("presetmsg").textContent = "Pick a preset to delete."; return; }
  if (!confirm("Delete this preset?")) return;
  try {
    await api("/api/presets/" + S.preset, { method: "DELETE" });
    setKey(S.preset, "");
    S.preset = "";
    saveSettings();
    await loadPresets();
    $("presetmsg").textContent = "Deleted.";
  } catch (e) { $("presetmsg").textContent = "Could not delete: " + e.message; }
}
async function autoBrowserPreset(url, fname) {
  try {
    await loadPresets();
    let p = PRESETS.find((x) => x.kind === "browser" && x.bmurl === url);
    if (!p) {
      const nm = ("Browser: " + fname.replace(".gguf", "")).slice(0, 40);
      const r = await api("/api/presets", post({ name: nm, kind: "browser", address: "", model: "", bmurl: url }));
      p = { id: r.id };
    }
    S.preset = String(p.id);
    saveSettings();
    await loadPresets();
  } catch (e) {}
}
async function browserStatus() {
  const E = await import("/static/engine.js");
  DEVNAME = (S.bmurl || "").split("/").pop().replace(".gguf", "");
  if (E.state.ready) { STAT.device = { state: "ok", text: "loaded" }; $("epstatus").textContent = "Model loaded in this browser."; }
  else if (E.state.loading) { STAT.device = { state: "unknown", text: "loading " + E.state.pct + "%" }; $("epstatus").textContent = "Loading..."; }
  else { STAT.device = { state: "bad", text: "not loaded" }; $("epstatus").textContent = "The model is not loaded. This happens after the page reloads. Tap Load model."; }
  renderCards();
}
async function loadBrowserModel() {
  if (!S.bmurl) { $("bloadmsg").textContent = "No model chosen. Use Set up a model in my browser."; return; }
  $("bloadgo").disabled = true;
  $("bloadbar").hidden = false;
  try {
    const E = await import("/static/engine.js");
    mark("load"); ev("load start (button)");
    await E.load(S.bmurl, 4096, (pct) => { $("bloadbar").value = pct; $("bloadmsg").textContent = "Loading " + pct + "%. Keep this page open."; });
    mark(""); ev("load done");
    $("bloadmsg").textContent = "Ready.";
  } catch (e) { mark(""); ev("load failed"); $("bloadmsg").textContent = "Failed: " + String((e && e.message) || e); }
  $("bloadgo").disabled = false;
  refreshStatus(true);
}
let ATT = null;
function attShow() { $("attname").textContent = ATT ? " " + ATT.name + (ATT.note || "") + " (tap to remove)" : ""; }
function attCanSee() {
  if (S.source !== "server") return false;
  const cur = SERVERS.find((s) => s.id === S.server) || SERVERS[0];
  return !!(cur && cur.vision);
}
function attImage(file) {
  return new Promise((ok, bad) => {
    const u = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, 768 / Math.max(im.width, im.height));
      const c = document.createElement("canvas");
      c.width = Math.round(im.width * k);
      c.height = Math.round(im.height * k);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u);
      ok(c.toDataURL("image/jpeg", 0.8));
    };
    im.onerror = () => { URL.revokeObjectURL(u); bad(new Error("could not read the image")); };
    im.src = u;
  });
}
async function attPick() {
  const f = $("filein").files[0];
  $("filein").value = "";
  if (!f) return;
  try {
    if (f.type.indexOf("image/") === 0) {
      if (!attCanSee()) { $("attname").textContent = " This model cannot see images. Choose the Homelab GPU server model."; return; }
      const d = await attImage(f);
      if (d.length > 500000) { $("attname").textContent = " Image is still too large after shrinking."; return; }
      ATT = { kind: "image", name: f.name, data: d, note: "" };
    } else {
      if (f.size > 200000) { $("attname").textContent = " File is over 200 KB. Attach a smaller one."; return; }
      let x = await f.text();
      if (x.indexOf("\u0000") >= 0) { $("attname").textContent = " That looks like a binary file. Only text files work."; return; }
      let note = "";
      if (x.length > 6000) { x = x.slice(0, 6000); note = " (cut to 6000 characters)"; }
      ATT = { kind: "text", name: f.name, text: x, note: note };
    }
    attShow();
  } catch (e) { $("attname").textContent = " Could not attach: " + String((e && e.message) || e); }
}
var ARENA = { ctl: null };
var GT = [];
var GT_CID = "";
var CONT = null;
var TEAM = { busy: false, stop: false };
var QUEUE = [];
var QCOL = ["#e67e22", "#9b59b6", "#1abc9c", "#e84393", "#f1c40f", "#2ecc71"];
var QCUR = null;
var LASTBY = {};
var TOOLS = [];
var GPARTS = [];
function gcol(w) { let n = 0; for (let i = 0; i < w.length; i++) n += w.charCodeAt(i); return n % 6; }
function curLabel() {
  if (S.source === "server") { const s = SERVERS.find((x) => x.id === S.server) || SERVERS[0]; return (s && s.label) || "Assistant"; }
  return DEVNAME || "My model";
}
function lastBy() { const k = Object.keys(LASTBY); return k.length ? " | " + k.map((n) => n + ": " + LASTBY[n]).join(", ") : ""; }
function toolsOn() { return (S.toolson || []).filter((n) => TOOLS.some((t) => t.name === n)); }
function toolsSum() { $("toolssum").textContent = "Tools: " + toolsOn().length + " of " + TOOLS.length + " on"; }
async function loadTools() {
  try { TOOLS = (await api("/api/tools")).map((x) => ({ name: x.function.name, desc: x.function.description || "" })); } catch (e) { TOOLS = []; }
  $("toolsd").hidden = !TOOLS.length;
  const box = $("toolslist");
  box.innerHTML = "";
  TOOLS.forEach((t) => {
    const row = el("label", "", "");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = (S.toolson || []).indexOf(t.name) >= 0;
    cb.onchange = () => {
      const a = (S.toolson || []).filter((n) => n !== t.name);
      if (cb.checked) a.push(t.name);
      S.toolson = a; saveSettings(); toolsSum(); updateCtx();
    };
    row.appendChild(cb);
    row.appendChild(el("span", t.name + " - " + t.desc.slice(0, 70), ""));
    box.appendChild(row);
  });
  toolsSum();
}
async function loadGuests() {
  let sv = [];
  try { sv = (await api("/api/model/status")).servers || []; } catch (e) {}
  try { await loadPresets(); } catch (e) {}
  const parts = [];
  sv.forEach((s) => parts.push({ k: "s:" + s.id, t: "s", id: s.id, label: s.label, ok: s.ok, cloud: false }));
  PRESETS.forEach((p) => {
    const br = p.kind === "browser";
    const ep = br ? BROWSER_EP : p.address;
    parts.push({ k: "p:" + p.id, t: "p", label: p.name, ep: ep, bmurl: p.bmurl, model: p.model, key: keyStore()[p.id] || "", cloud: !br && !isTrusted(ep), ok: true });
  });
  GPARTS = parts;
  renderGuests();
}
function mainKey() {
  if (S.source === "server") { const s = SERVERS.find((x) => x.id === S.server) || SERVERS[0]; return s ? "s:" + s.id : ""; }
  const p = PRESETS.find((x) => String(x.id) === String(S.preset));
  return p ? "p:" + p.id : "main";
}
function guestList() { const mk = mainKey(); return GPARTS.filter((p) => p.ok && p.k !== mk && (S.guests || []).indexOf(p.k) >= 0); }
function mainPart() {
  if (S.source === "server") { const s = SERVERS.find((x) => x.id === S.server) || SERVERS[0]; return s ? { k: "s:" + s.id, t: "s", id: s.id, label: s.label } : null; }
  return { k: "main", t: "p", label: curLabel(), ep: S.ep, bmurl: S.bmurl, model: S.epmodel, key: S.epkey, cloud: isCloud() };
}
function renderGuests() {
  const box = $("guestlist");
  box.innerHTML = "";
  const mk = mainKey();
  GPARTS.filter((p) => p.k !== mk).forEach((p) => {
    const row = el("label", "", "");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.disabled = !p.ok;
    cb.checked = (S.guests || []).indexOf(p.k) >= 0;
    cb.onchange = () => {
      const a = (S.guests || []).filter((n) => n !== p.k);
      if (cb.checked) a.push(p.k);
      S.guests = a; saveSettings(); renderGuests(); teamUi();
    };
    row.appendChild(cb);
    row.appendChild(el("span", p.label + (p.t === "s" ? " (server)" : p.cloud ? " (cloud, no tools)" : p.ep === BROWSER_EP ? " (this browser)" : " (my device)") + (p.ok ? "" : " (not reachable)"), ""));
    const gpf = pfOf(p);
    const bits = [];
    if (gpf.sys) bits.push("own instructions");
    if (gpf.temp) bits.push("temp " + gpf.temp);
    if (gpf.top_p) bits.push("top-p " + gpf.top_p);
    if (gpf.max_tokens) bits.push("max " + gpf.max_tokens);
    if (gpf.tools) bits.push(gpf.tools === "-" ? "no tools" : "tools " + gpf.tools);
    row.appendChild(el("small", bits.length ? " [" + bits.join(", ") + "]" : "", ""));
    const eb = document.createElement("button");
    eb.textContent = "Edit";
    eb.onclick = (ev) => { ev.preventDefault(); PFT = p.k; goTo("models"); };
    row.appendChild(eb);
    box.appendChild(row);
  });
  $("guestsum").textContent = "Guests: " + guestList().length + " joined";
}
function teamUi() {
  if (!CONT) return;
  const n = guestList().length;
  CONT.dataset.cid = cid;
  CONT.hidden = !cid || n < 1;
  CONT.querySelector("#contstop").hidden = !TEAM.busy;
  qRender();
  tsRender();
}
var GUEST_TIMEOUT = 180000;
var TS = {};
function isSkip(t) { return /^\W*skip\W*$/i.test(String(t || "").trim()); }
function extractAsk(t) {
  const s = String(t || "");
  const m = s.match(/\[ask:\s*([^\]]{1,60})\]\s*$/i);
  if (!m) return { text: s, ask: "" };
  return { text: s.slice(0, m.index).trim(), ask: m[1].trim() };
}
function delegateAsk(p, name) {
  const target = qAll().find((x) => x.k !== p.k && x.label.trim().toLowerCase() === name.trim().toLowerCase());
  const lg = $("log");
  if (target) { qAdd([target]); return; }
  if (name.trim().toLowerCase() === p.label.trim().toLowerCase()) return;
  const n = document.createElement("div");
  n.className = "gl";
  n.textContent = p.label + " tried to ask " + name + ", who is not in this chat.";
  lg.insertBefore(n, CONT && CONT.parentNode === lg ? CONT : null);
}
function tsSet(label, state, text) { TS[label] = { state: state, text: text || "" }; tsRender(); }
function tsRender() {
  if (!CONT) return;
  const box = CONT.querySelector("#teamstat");
  if (!box) return;
  box.innerHTML = "";
  if (!TEAM.busy && !QUEUE.length) return;
  Object.keys(TS).forEach((k) => { box.appendChild(el("div", k + ": " + TS[k].text, "gstat g" + gcol(k))); });
}
async function guestServer(p, st) {
  ARENA.ctl = new AbortController();
  const r = await fetch("/api/arena", Object.assign(post({ server: p.id, chat_id: cid, tools: toolsFor(pfOf(p)), params: pfParams(pfOf(p)), system_text: pfOf(p).sys || "", others: [mainPart()].concat(guestList()).filter((x) => x && x.k !== p.k).map((x) => x.label), transcript: GT, delegate: !!S.delegate }), { signal: ARENA.ctl.signal }));
  if (!r.ok) throw new Error("HTTP " + r.status);
  const rd = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let reply = "";
  let err = "";
  while (true) {
    const { value, done } = await rd.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (line.indexOf("data: ") !== 0) continue;
      const e = JSON.parse(line.slice(6));
      if (e.type === "queued") { st.textContent = p.label + " is waiting in line"; tsSet(p.label, "queued", "waiting in line on the server"); }
      else if (e.type === "status") { st.textContent = p.label + ": " + e.text; tsSet(p.label, "working", e.text); }
      else if (e.type === "tool") { st.textContent = p.label + " calls " + e.name + " " + JSON.stringify(e.args); tsSet(p.label, "working", "calling " + e.name); }
      else if (e.type === "done") { reply = e.content; if (e.prompt_tokens) LASTBY[p.label] = e.prompt_tokens; if (e.error) err = String(e.content || "").replace(/^\(no reply: /, "").replace(/\)$/, ""); else if (e.skip) reply = "[skip]"; }
    }
  }
  if (err) throw new Error(err);
  return reply;
}
async function guestFetch(p, body) {
  if (p.ep === BROWSER_EP) {
    const E = await import("/static/engine.js");
    if (!E.state.ready || E.state.url !== p.bmurl) { mark("load"); ev("guest load " + String(p.bmurl).split("/").pop()); await E.load(p.bmurl, 4096); mark(""); }
    mark("reply"); const d = await E.chat(body); mark("");
    return d;
  }
  const url = p.ep.replace(/\/+$/, "") + "/chat/completions";
  const o = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ARENA.ctl.signal };
  if (p.key) o.headers["Authorization"] = "Bearer " + p.key;
  const sp = addrSpace(url);
  if (sp) o.targetAddressSpace = sp;
  const r = await fetch(url, o);
  if (!r.ok) throw new Error(p.label + " answered HTTP " + r.status);
  return await r.json();
}
function lastAsk() {
  const e = GT.slice().reverse().find((x) => x.who === "Admin");
  return e ? "\n\nThe admin's latest message: " + String(e.text).slice(0, 500) : "";
}
async function guestPage(p, st) {
  ARENA.ctl = new AbortController();
  const others = [mainPart()].concat(guestList()).filter((x) => x && x.k !== p.k).map((x) => x.label).join(", ");
  const sys = "You are " + p.label + ", one of the assistants in a team in a homelab chat. The others are: " + others + ". They are AI models, not people. The admin is the only person and may ask the team to continue. Read the transcript, then reply in 1 to 3 sentences. Build on the last reply: add one new point, correct a mistake, or answer a question another model asked you. Do not repeat earlier points and do not write a full report. If you agree, say so in one line. If you have nothing new to add, reply with exactly [skip] and nothing else. Never write lines as another speaker, such as Admin:. Copy node names, container names, IDs and IP addresses exactly as they appear in tool results. " +
    (p.cloud ? "You have no tools. Other team members can use read-only tools, and you can read their results in the transcript. If you need facts, ask them. You cannot change anything." : "You may use the tools you are given. They are read-only. Never invent tool arguments. You cannot change anything.") +
    (S.delegate ? " If you want one of the other listed models to take the next turn, end your reply with exactly: [ask: Name]. Use the name exactly as listed above (" + others + "). At most one such line, only at the very end of your reply, and only with a real reason." : "");
  const tr = GT.slice(-20).map((e) => e.who + ": " + String(e.text).slice(0, 2000)).join("\n\n").slice(-7000);
  const msgs = [{ role: "system", content: sys + (pfOf(p).sys ? " Extra instructions for you: " + pfOf(p).sys : "") }, { role: "user", content: "Transcript so far:\n\n" + tr + "\n\nYour turn, " + p.label + "." + lastAsk() }];
  let tools = [];
  if (!p.cloud) { try { const on = toolsFor(pfOf(p)); tools = (await api("/api/tools")).filter((x) => on.indexOf(x.function.name) >= 0); } catch (e) {} }
  let reply = "";
  tsSet(p.label, "working", "thinking");
  for (let rnd = 0; rnd < 4; rnd++) {
    const body = { messages: msgs, max_tokens: 1500 };
    if (p.model) body.model = p.model;
    if (tools.length) body.tools = tools;
    const gpf = pfOf(p);
    if (gpf.temp) body.temperature = parseFloat(gpf.temp);
    if (gpf.top_p) body.top_p = parseFloat(gpf.top_p);
    if (gpf.max_tokens) body.max_tokens = parseInt(gpf.max_tokens);
    assertNoTools(p.cloud, body);
    const d = await guestFetch(p, body);
    if (d.usage && d.usage.prompt_tokens) LASTBY[p.label] = d.usage.prompt_tokens;
    addUsage(p.k, d.usage);
    const m = d.choices[0].message;
    const calls = m.tool_calls || [];
    if (calls.length && tools.length) {
      msgs.push({ role: "assistant", content: m.content || "", tool_calls: calls });
      for (const tc of calls) {
        let args = {};
        try { args = JSON.parse(tc.function.arguments || "{}"); } catch (e) {}
        st.textContent = p.label + " calls " + tc.function.name + " " + JSON.stringify(args);
        tsSet(p.label, "working", "calling " + tc.function.name);
        let out = "";
        try { out = (await api("/api/tools/call", post({ name: tc.function.name, arguments: args }))).result; }
        catch (e) { out = "tool error: " + e.message; }
        msgs.push({ role: "tool", tool_call_id: tc.id || "", content: out });
      }
      continue;
    }
    reply = splitThink((m.content || "").trim()).content;
    break;
  }
  if (!reply) throw new Error("no answer (the model returned nothing or used all its tool rounds)");
  if (isSkip(reply)) return "[skip]";
  reply = reply.replace(/\s*\[skip\]\W*$/i, "").trim() || reply;
  await api("/api/chat/save", post({ chat_id: cid, role: "assistant", content: reply, model: p.label }));
  return reply;
}
async function guestTurn(p) {
  const st = add("a", p.label + " is working...");
  tsSet(p.label, "working", "thinking");
  let reply = "";
  let failed = "";
  const run = p.t === "s" ? guestServer(p, st) : guestPage(p, st);
  const ctl = ARENA.ctl;
  run.catch(() => {});
  let timer;
  const tmo = new Promise((_, rej) => { timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} rej(new Error("timed out after " + Math.round(GUEST_TIMEOUT / 1000) + " s")); }, GUEST_TIMEOUT); });
  try { reply = await Promise.race([run, tmo]); }
  catch (e) { failed = TEAM.stop ? "stopped" : String((e && e.message) || e); }
  clearTimeout(timer);
  st.remove();
  if (failed === "stopped") { tsSet(p.label, "stopped", "stopped"); return; }
  if (failed) {
    tsSet(p.label, "error", "error: " + failed);
    add("a", p.label + " could not answer: " + failed, "", p.label).classList.add("gerr");
    olierr("guest error: " + p.label + ": " + failed);
    return;
  }
  const asked = extractAsk(reply);
  reply = asked.text;
  if (isSkip(reply)) {
    tsSet(p.label, "skipped", "skipped, nothing to add");
    const n = document.createElement("div");
    n.className = "gl";
    n.textContent = p.label + " skipped (nothing to add)";
    const lg = $("log");
    lg.insertBefore(n, CONT && CONT.parentNode === lg ? CONT : null);
  } else {
    tsSet(p.label, "done", "answered");
    add("a", reply, "", p.label);
    GT.push({ who: p.label, text: reply });
  }
  if (S.delegate && asked.ask) delegateAsk(p, asked.ask);
}
function qAll() { return [mainPart()].concat(guestList()).filter((x) => x); }
function qAdd(parts) {
  let msg = "";
  parts.forEach((p) => {
    if (QUEUE.length >= 12) { msg = "The queue is full (12 turns)."; return; }
    const seq = (QCUR ? [QCUR.k] : []).concat(QUEUE.map((x) => x.k));
    let run = 0;
    for (let i = seq.length - 1; i >= 0 && seq[i] === p.k; i--) run++;
    if (run >= 3) { msg = p.label + " already has 3 turns in a row."; return; }
    QUEUE.push(p);
    tsSet(p.label, "waiting", "in the queue");
  });
  $("qmsg").textContent = msg;
  qRender();
}
function qRender() {
  if (!CONT) return;
  const s = $("qstrip");
  s.innerHTML = "";
  const mk = (p, cur) => {
    const b = document.createElement("button");
    b.className = "qdot" + (cur ? " qcur" : "");
    b.style.background = QCOL[gcol(p.label)];
    b.title = cur ? p.label + " (running)" : p.label + " (tap to remove)";
    if (!cur) { b.onclick = () => { const i = QUEUE.indexOf(p); if (i >= 0) { QUEUE.splice(i, 1); qRender(); } }; }
    s.appendChild(b);
  };
  if (QCUR) mk(QCUR, true);
  QUEUE.forEach((p) => mk(p, false));
  $("qclear").hidden = !QUEUE.length;
  $("qnow").textContent = QCUR ? QCUR.label : "";
  const sel = $("qwho");
  const keep = sel.value;
  sel.innerHTML = "";
  qAll().forEach((p) => { const o = el("option", p.label, ""); o.value = p.k; sel.appendChild(o); });
  if (keep) sel.value = keep;
}
async function qRun() {
  if (!cid || TEAM.busy) return;
  TEAM.busy = true; TEAM.stop = false; teamUi();
  try {
    while (QUEUE.length && !TEAM.stop) {
      QCUR = QUEUE.shift();
      qRender();
      try { await guestTurn(QCUR); } catch (e) {}
    }
  } catch (e) {}
  QCUR = null;
  TEAM.busy = false; teamUi(); updateCtx();
}
async function runTeam(parts, n) {
  for (let i = 0; i < n; i++) qAdd(parts);
  await qRun();
}
var ADM_BUSY = false;
async function renderAdmin() {
  if (ADM_BUSY) return;
  ADM_BUSY = true;
  try {
    const u = await api("/api/admin/usage");
    $("adm-usage").textContent = (u.users.map((x) => x.user + ": asked " + x.asked + ", answered " + x.answered + ", tool calls " + x.tool_calls + ", last " + (x.last ? new Date(x.last * 1000).toLocaleString() : "-")).join("\n") || "no users yet") +
      "\n\nReplies per model:\n" + (u.models.map((m) => m.model + ": " + m.n).join("\n") || "none");
    const us = await api("/api/admin/users");
    const names = TOOLS.map((t) => t.name);
    const box = $("adm-tools");
    box.innerHTML = "";
    us.forEach((x) => {
      const d = el("div", "", "");
      d.appendChild(el("b", x.user, ""));
      names.forEach((n) => {
        const row = el("label", "", "");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = x.tools.indexOf(n) >= 0;
        cb.onchange = async () => {
          try { await api("/api/admin/tools", post({ user: x.user, tool: n, allow: cb.checked })); }
          catch (e) { cb.checked = !cb.checked; }
        };
        row.appendChild(cb);
        row.appendChild(el("span", " " + n, ""));
        d.appendChild(row);
      });
      box.appendChild(d);
    });
    await renderAdminLog();
  } catch (e) { $("adm-usage").textContent = "Could not load: " + String((e && e.message) || e); }
  ADM_BUSY = false;
}
async function renderAdminLog() {
  const src = $("adm-src").value;
  if (src) {
    try { $("adm-log").textContent = (await api("/api/admin/journal?unit=" + src + "&lines=200")).text; }
    catch (e) { $("adm-log").textContent = "Could not load: " + String((e && e.message) || e); }
    return;
  }
  const q = "?kind=" + encodeURIComponent($("adm-kind").value) + "&user=" + encodeURIComponent($("adm-user").value.trim()) + "&limit=200";
  try {
    const ev = await api("/api/admin/events" + q);
    $("adm-log").textContent = ev.map((e) => new Date(e.ts * 1000).toLocaleString() + "  " + e.user + "  [" + e.kind + "]  " + e.detail).join("\n") || "no events";
  } catch (e) { $("adm-log").textContent = "Could not load: " + String((e && e.message) || e); }
}
var EDITQ = [];
var EDITADMIN = null;
async function pollEdits() {
  try {
    if (EDITADMIN === null) EDITADMIN = !!(await api("/api/me")).admin;
    if (!EDITADMIN) return;
    EDITQ = await api("/api/admin/edits");
  } catch (e) { return; }
  $("editbadge").hidden = !EDITQ.length;
  $("editbadge").textContent = EDITQ.length + (EDITQ.length === 1 ? " edit" : " edits") + " waiting for approval";
  if (!EDITQ.length) $("editpop").hidden = true;
}
function editReady() {
  const e = EDITQ[0];
  const d = $("editdiff");
  const atEnd = d.scrollTop + d.clientHeight >= d.scrollHeight - 4;
  $("editok").disabled = !(e && e.ok && atEnd);
}
function showEdit() {
  const e = EDITQ[0];
  if (!e) { $("editpop").hidden = true; return; }
  $("editpop").hidden = false;
  $("edittitle").textContent = "Edit #" + e.id + " by " + e.user + ": " + e.path + (EDITQ.length > 1 ? "  (" + EDITQ.length + " waiting)" : "");
  $("editdiff").textContent = e.diff;
  $("editdiff").scrollTop = 0;
  $("editmsg").textContent = e.ok ? "Read the whole change. Approve turns on when you reach the end. Approving only writes the file. It does not commit or push." : "This edit can no longer be applied. Reject it.";
  editReady();
}
async function editAct(kind) {
  const e = EDITQ[0];
  if (!e) return;
  try { await api("/api/admin/edits/" + e.id + "/" + kind, post({})); $("editmsg").textContent = ""; }
  catch (x) { $("editmsg").textContent = "Failed: " + String((x && x.message) || x); return; }
  const note = kind === "approve"
    ? "[Edit to " + e.path + " was approved by admin and written.]"
    : "[Edit to " + e.path + " was rejected by admin; file not modified.]";
  if (cid) {
    HIST.push({ role: "user", content: note });
    add("note", note);
    api("/api/chat/save", post({ chat_id: cid, role: "user", content: note })).catch(() => {});
  }
  await pollEdits();
  showEdit();
}
function initMenu() {
  document.querySelectorAll("[data-go]").forEach((b) => { b.onclick = () => goTo(b.getAttribute("data-go")); });
  document.querySelectorAll(".back").forEach((b) => {
    b.onclick = () => { const h = location.hash.replace("#", ""); location.hash = PARENT[h] || ""; };
  });
  $("chip").onclick = () => goTo("models");
  $("card-server").onclick = () => setSource("server");
  $("card-device").onclick = () => setSource("device");
  $("lookram").onclick = lookupRam;
  $("serversel").onchange = () => { S.server = $("serversel").value; PFT = ""; saveSettings(); refreshStatus(false); pfLoadBox(); };
  $("presetsel").onchange = pickPreset;
  $("provsel").onchange = () => { const p = PROV[$("provsel").value]; if (!p) return; S.ep = p.ep; S.epmodel = p.model; $("ep").value = p.ep; $("epmodel").value = p.model; saveSettings(); updateCtx(); };
  $("usagereset").onclick = () => { try { localStorage.removeItem("olibot_usage"); } catch (e) {} showUsage(); };
  showUsage();
  $("attach").onclick = () => $("filein").click();
  $("filein").onchange = attPick;
  $("attname").onclick = () => { ATT = null; attShow(); };
  CONT = $("contbar");
  $("editbadge").onclick = showEdit;
  $("editdiff").addEventListener("scroll", editReady);
  $("editok").onclick = () => editAct("approve");
  $("editno").onclick = () => editAct("reject");
  $("editlater").onclick = () => { $("editpop").hidden = true; };
  pollEdits();
  setInterval(() => { if (!document.hidden) pollEdits(); }, 15000);
  $("adm-refresh").onclick = renderAdminLog;
  $("adm-kind").onchange = renderAdminLog;
  $("adm-src").onchange = renderAdminLog;
  $("adm-copy").onclick = () => { try { navigator.clipboard.writeText($("adm-log").textContent); } catch (e) {} };
  api("/api/me").then((m) => { $("menu-admin").style.display = m.admin ? "" : "none"; }).catch(() => {});
  $("qadd").onclick = () => { const p = qAll().find((x) => x.k === $("qwho").value); if (p) { qAdd([p]); qRun(); } };
  $("qall").onclick = () => { qAdd(qAll()); qRun(); };
  $("qclear").onclick = () => { QUEUE = []; qRender(); };
  $("contstop").onclick = () => { QUEUE = []; TEAM.stop = true; try { ARENA.ctl.abort(); } catch (e) {} qRender(); };
  loadTools();
  api("/api/me").then((m) => { if (m.admin) { $("guestd").hidden = false; loadGuests(); } }).catch(() => {});
  $("presetnew").onclick = () => savePreset(false);
  $("presetupd").onclick = () => savePreset(true);
  $("presetdel").onclick = delPreset;
  $("bloadgo").onclick = loadBrowserModel;
  $("bm-unload").onclick = async () => { try { const E = await import("/static/engine.js"); await E.unload(); ev("unload"); } catch (e) {} renderBrowserScreen(); refreshStatus(true); };
  $("bm-refresh").onclick = renderBrowserScreen;
  $("bm-copy").onclick = () => { try { navigator.clipboard.writeText($("bm-log").textContent); } catch (e) {} };
  $("bm-clear").onclick = () => { try { localStorage.removeItem("olibot_log"); } catch (e) {} renderBrowserScreen(); };
  const pm = localStorage.getItem("olibot_mark");
  if (pm) { ev("PAGE RESTARTED during: " + pm); mark(""); }
  document.addEventListener("visibilitychange", () => ev("page " + document.visibilityState));
  window.addEventListener("pagehide", (e) => ev("pagehide persisted=" + e.persisted));
  window.addEventListener("pageshow", (e) => ev("pageshow persisted=" + e.persisted));
  loadPresets();
  window.addEventListener("hashchange", route);
  route();
  refreshStatus(false);
  setInterval(() => { if (!document.hidden) refreshStatus(false); }, 60000);
  readModel();
}

// ---- memory and chat summary ----
let MEMC = 0;
let SUMC = 0;
async function refreshMem() {
  try {
    const m = await api("/api/memories");
    MEMC = Math.min(1200, m.reduce((n, x) => n + x.text.length + 2, 0));
  } catch (e) {}
  SUMC = 0;
  if (cid) {
    try { SUMC = (await api("/api/chats/" + cid + "/summary")).summary.length; } catch (e) {}
  }
  updateCtx();
}
async function loadMemory() {
  $("usemem").value = S.usemem;
  const box = $("memlist");
  box.innerHTML = "";
  try {
    const m = await api("/api/memories");
    if (!m.length) box.appendChild(el("p", "Nothing yet. Add short facts the assistant should always know, such as how you like answers.", "hint"));
    m.forEach((x) => {
      const row = el("div", undefined, "memrow");
      row.appendChild(el("span", x.text));
      const b = el("button", "Delete");
      b.onclick = async () => { await fetch("/api/memories/" + x.id, { method: "DELETE" }); loadMemory(); refreshMem(); };
      row.appendChild(b);
      box.appendChild(row);
    });
  } catch (e) { box.textContent = "Could not load memory (" + e.message + ")."; }
  $("sumtext").value = "";
  $("summsg").textContent = "";
  if (!cid) {
    $("sumhint").textContent = "Open or start a chat first. A summary belongs to one chat.";
    $("sumtext").disabled = true;
    return;
  }
  $("sumtext").disabled = false;
  try {
    const r = await api("/api/chats/" + cid + "/summary");
    $("sumtext").value = r.summary;
    $("sumhint").textContent = r.summary ? "This summary stands in for the older messages of this chat. You can fix it." :
      "No summary yet. One is written automatically when a chat gets long, if the server model is free.";
  } catch (e) { $("sumhint").textContent = "Could not load the summary (" + e.message + ")."; }
}
async function addMemory() {
  const t = $("memnew").value.trim();
  if (!t) return;
  const r = await fetch("/api/memories", post({ text: t }));
  if (!r.ok) { $("summsg").textContent = r.status === 400 ? "Memory is full (100 items). Delete some first." : "Could not save (" + r.status + ")."; return; }
  $("memnew").value = "";
  loadMemory();
  refreshMem();
}
async function saveSummary() {
  if (!cid) return;
  const r = await fetch("/api/chats/" + cid + "/summary", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ summary: $("sumtext").value }) });
  $("summsg").textContent = r.ok ? "Saved." : "Could not save (" + r.status + ").";
  refreshMem();
}
async function summarizeNow() {
  if (!cid) return;
  $("summsg").textContent = "Summarizing. This can take a minute...";
  try {
    const r = await api("/api/chats/" + cid + "/summarize", post({}));
    await loadMemory();
    $("summsg").textContent = r.result;
    refreshMem();
  } catch (e) { $("summsg").textContent = "Could not summarize (" + e.message + ")."; }
}
function initMemory() {
  $("memadd").onclick = addMemory;
  $("memnew").onkeydown = (e) => { if (e.key === "Enter") addMemory(); };
  $("sumsave").onclick = saveSummary;
  $("sumnow").onclick = summarizeNow;
  refreshMem();
}

// ---- trusted and cloud endpoints ----
function isTrusted(url) {
  let h = "";
  try { h = new URL(url).hostname.toLowerCase(); } catch (e) { return false; }
  if (addrSpace(url)) return true;
  if (/^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./.test(h)) return true;
  const t = (CFG && CFG.trusted_hosts) || [".example.com", ".ts.net"];
  return t.some((x) => h === x.replace(/^\./, "") || h.endsWith(x));
}
function isCloud() { return S.source === "device" && S.ep !== BROWSER_EP && !isTrusted(S.ep); }

// ---- feedback, edit, regenerate ----
function lastBar() {
  document.querySelectorAll(".lb").forEach((x) => x.remove());
  if (!cid || $("go").disabled || !document.querySelector("#log .m.u")) return;
  const bubs = document.querySelectorAll("#log .m.a");
  const b = bubs[bubs.length - 1];
  const kids = $("log").children;
  if (!b || kids[kids.length - 1] !== b) return;
  let fb = b.querySelector(".fb");
  if (!fb) { fb = document.createElement("div"); fb.className = "fb"; b.appendChild(fb); }
  const e = document.createElement("button");
  e.className = "lb";
  e.textContent = "Edit last message";
  e.onclick = () => redo(true);
  const g = document.createElement("button");
  g.className = "lb";
  g.textContent = "Regenerate reply";
  g.onclick = () => redo(false);
  fb.appendChild(e);
  fb.appendChild(g);
  $("log").scrollTop = 1e9;
}
async function redo(edit) {
  if (!cid || $("go").disabled) return;
  try {
    if (edit) {
      const m = await api("/api/chats/" + cid);
      let last = "";
      m.forEach((x) => { if (x.role === "user") last = x.content; });
      if (!last) return;
      $("t").value = last;
      EDIT = true;
      $("t").focus();
      updateCtx();
      return;
    }
    const r = await api("/api/chats/" + cid + "/trim", post({}));
    await load(cid);
    $("t").value = r.text;
    await send();
  } catch (e) { alert("Could not do that (" + e.message + ")."); }
}
async function loadAdminFb() {
  try {
    const r = await api("/api/feedback/summary");
    const lines = ["Users who gave feedback: " + r.users];
    r.rows.forEach((x) => lines.push((x.model || "?") + (x.cloud ? " (cloud)" : "") + ": " + (x.rating > 0 ? "likes " : "dislikes ") + x.n));
    if (!r.rows.length) lines.push("No feedback yet.");
    $("adm-fb").textContent = lines.join("\n");
  } catch (e) { $("adm-fb").textContent = "Could not load (" + e.message + ")."; }
}
function initDeclutter() {
  const box = $("morebox");
  $("more").onclick = () => { box.style.display = box.style.display === "none" ? "flex" : "none"; };
  box.querySelectorAll("button").forEach((x) => x.addEventListener("click", () => { box.style.display = "none"; }));
}
function initFeedback() {
  const st = document.createElement("style");
  st.textContent = ".fb{margin-top:6px;display:flex;gap:6px;align-items:center;font-size:12px}.fb button{padding:2px 8px;font-size:12px}.fb button.on{background:var(--acc);color:var(--on-acc)}.lastbar{display:flex;gap:8px;margin:6px 0}.lastbar button{font-size:13px}";
  document.head.appendChild(st);
  const jput = (b) => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
  const closeNote = () => { $("fbnote").style.display = "none"; try { localStorage.setItem("olibot_fbnote", "1"); } catch (e) {} };
  api("/api/feedback/prefs").then((p) => {
    FBP = p;
    $("fbon").checked = !!p.on;
    $("fbcloud").checked = !!p.cloud;
    let seen = "";
    try { seen = localStorage.getItem("olibot_fbnote") || ""; } catch (e) {}
    if (!seen && p.on) $("fbnote").style.display = "block";
  }).catch(() => {});
  $("fbok").onclick = closeNote;
  $("fbgo").onclick = () => { closeNote(); goTo("chat"); };
  const delMine = async () => { await fetch("/api/feedback/mine", { method: "DELETE" }); $("fbmsg").textContent = "Your saved feedback was deleted."; };
  $("fbon").onchange = async () => {
    const on = $("fbon").checked;
    try { FBP = await api("/api/feedback/prefs", jput({ on: on })); } catch (e) { $("fbmsg").textContent = "Could not save."; return; }
    if (!on && confirm("Feedback saving is off. Also delete the feedback already saved?")) await delMine();
  };
  $("fbcloud").onchange = async () => {
    try { FBP = await api("/api/feedback/prefs", jput({ cloud: $("fbcloud").checked })); } catch (e) { $("fbmsg").textContent = "Could not save."; }
  };
  $("fbexp").onclick = () => window.open("/api/feedback/mine", "_blank");
  $("fbdel").onclick = async () => { if (confirm("Delete all your saved feedback?")) await delMine(); };
  $("adm-fbexp").onclick = () => window.open("/api/feedback/export", "_blank");
}

// ---- wiring ----
applySettings();
initSettings();
initSetup();
initBrowser();
initMenu();
initMemory();
initDeclutter();
initProfile();
initFeedback();
$("go").onclick = send;
$("t").oninput = updateCtx;
$("t").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } };
$("chats").onchange = (e) => load(e.target.value);
$("new").onclick = () => { cid = ""; HIST = []; $("log").innerHTML = ""; $("chats").value = ""; updateCtx(); };
$("del").onclick = async () => {
  if (!cid || !confirm("Delete this chat?")) return;
  await fetch("/api/chats/" + cid, { method: "DELETE" });
  await load("");
  await list();
};
$("dl").onclick = () => {
  if (!cid) { alert("No chat open to download."); return; }
  window.open("/api/chats/" + cid + "/download", "_blank");
};
api("/api/me").then((m) => { ME = m; $("who").textContent = m.user + (m.admin ? " (admin)" : ""); updateCtx(); });
api("/api/config").then((c) => { CFG = c; $("defprompt").textContent = c.system_prompt; renderRecommended(); renderCards(); updateCtx(); });
list();
updateCtx();
