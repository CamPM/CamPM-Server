import { Wllama } from "/static/vendor/wllama.min.js";
let w = null;
let busy = false;
let mgr = null;
export const state = { ready: false, loading: false, pct: 0, url: "", error: "", multithread: false };
function make() {
  const x = new Wllama({ default: "/static/vendor/wllama.wasm" });
  x.setCompat({ wasm: "/static/vendor/wllama-compat.wasm" });
  return x;
}
export async function unload() {
  if (busy) throw new Error("A model is loading. Please wait.");
  if (w) { try { await w.exit(); } catch (e) {} }
  w = null; state.ready = false; state.url = ""; state.multithread = false;
}
export async function load(url, nctx, onProgress) {
  if (busy) throw new Error("A model is already loading. Please wait.");
  if (w && state.url === url) return;
  if (w) await unload();
  busy = true; state.loading = true; state.error = ""; state.pct = 0;
  try {
    const x = make();
    await x.loadModelFromUrl(url, {
      n_ctx: nctx || 2048,
      jinja: true,
      progressCallback: (p) => {
        state.pct = p.total ? Math.floor((100 * p.loaded) / p.total) : 0;
        if (onProgress) onProgress(state.pct);
      },
    });
    w = x; state.url = url; state.ready = true; state.multithread = x.isMultithread();
  } catch (e) {
    state.error = String((e && e.message) || e); throw e;
  } finally { busy = false; state.loading = false; }
}
export async function chat(body) {
  if (!w) throw new Error("No model is loaded.");
  const o = { messages: body.messages, max_tokens: body.max_tokens };
  if (body.tools && body.tools.length) { o.tools = body.tools; o.tool_choice = "auto"; }
  return await w.createChatCompletion(o);
}
const keyOf = (e) => (e.metadata && e.metadata.originalURL) || e.name;
export async function list() {
  if (!mgr) mgr = make();
  const es = await mgr.cacheManager.list();
  const m = {};
  es.forEach((e) => {
    const k = keyOf(e);
    const o = m[k] || (m[k] = { url: k, size: 0, total: 0 });
    o.size += e.size || 0;
    o.total = Math.max(o.total, (e.metadata && e.metadata.originalSize) || 0);
  });
  return Object.values(m);
}
export async function remove(url) {
  if (state.url === url) await unload();
  if (!mgr) mgr = make();
  await mgr.cacheManager.deleteMany((e) => keyOf(e) === url);
}
