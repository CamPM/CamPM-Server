import asyncio
import subprocess
import hashlib
import json
import os
import re
import sqlite3
import time
import uuid

import httpx
import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from mcp import ClientSession

try:
    from mcp.client.streamable_http import streamablehttp_client as mcp_client
except ImportError:
    from mcp.client.streamable_http import streamable_http_client as mcp_client

LMS_URL = os.environ.get("LMS_URL", "http://192.0.2.169:1234/v1")
MODEL = os.environ.get("CHAT_MODEL", "ternary-bonsai-2-4b-mlx")
MCP_URL = "http://127.0.0.1:8001/mcp"
ADMIN_GROUP = os.environ.get("ADMIN_GROUP", "home admins")
DB = os.environ.get("CHAT_DB", "/var/lib/localai-chat/chat.db")


def tok(p):
    with open(p) as f:
        return f.read().strip()


LMS_KEY = tok("/etc/localai-chat/lms_token")
MCP_KEY = tok("/etc/localai-chat/mcp_token")
HERE = os.path.dirname(os.path.abspath(__file__))
CFG_PATH = os.path.join(HERE, "config.json")
DEFAULT_CFG = {"model": MODEL, "system_prompt": "You are a homelab assistant. Be short and exact.",
               "history_chars": 9000, "max_tokens": 3000, "max_rounds": 4}


def cfg():
    c = dict(DEFAULT_CFG)
    try:
        with open(CFG_PATH) as f:
            c.update(json.load(f))
    except Exception:
        pass
    return c


def server_list():
    c = cfg()
    out = []
    for s in c.get("servers") or []:
        try:
            key = tok(s["token_file"]) if s.get("token_file") else ""
            h = {"Authorization": "Bearer " + key} if key else {}
            out.append({"id": str(s["id"]), "label": str(s.get("label", s["id"])),
                        "url": str(s["url"]).rstrip("/"), "model": str(s["model"]), "headers": h, "vision": bool(s.get("vision"))})
        except Exception:
            pass
    if not out:
        out.append({"id": "default", "label": c.get("server_label", "Homelab server"), "url": LMS_URL,
                    "model": c["model"], "headers": {"Authorization": "Bearer " + LMS_KEY}})
    d = c.get("default_server")
    out.sort(key=lambda s: s["id"] != d)
    return out


def server(sid):
    L = server_list()
    for s in L:
        if s["id"] == sid:
            return s
    return L[0]


def strip_name(t, label):
    t = (t or "").strip()
    for pre in (label + ":", "[" + label + "]", "**" + label + ":**", label + " :"):
        if t.startswith(pre):
            return t[len(pre):].strip()
    return t


class NoCacheStatic(StaticFiles):
    def file_response(self, *a, **k):
        r = super().file_response(*a, **k)
        r.headers["Cache-Control"] = "no-cache"
        return r
LOCK = asyncio.Lock()
WAITING = 0
TASKS = set()


def q(sql, args=()):
    c = sqlite3.connect(DB)
    try:
        c.row_factory = sqlite3.Row
        rows = c.execute(sql, args).fetchall()
        c.commit()
        return rows
    finally:
        c.close()


def init():
    c = sqlite3.connect(DB)
    c.executescript(
        "CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, user TEXT, title TEXT, ts REAL);"
        "CREATE TABLE IF NOT EXISTS msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT, user TEXT,"
        " role TEXT, content TEXT, reasoning TEXT, ts REAL);"
        "CREATE INDEX IF NOT EXISTS msgs_chat ON msgs(chat);"
        "CREATE TABLE IF NOT EXISTS tool_log(id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT, name TEXT, args TEXT, ok INTEGER, ts REAL);")
    c.commit()
    c.close()


def init_admin():
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL, user TEXT, kind TEXT, detail TEXT)")
    c.execute("CREATE TABLE IF NOT EXISTS tool_allow(user TEXT, tool TEXT, PRIMARY KEY(user, tool))")
    c.commit()
    c.close()


def log_ev(user, kind, detail):
    try:
        q("INSERT INTO events(ts,user,kind,detail) VALUES(?,?,?,?)", (time.time(), str(user)[:80], str(kind)[:20], str(detail)[:700]))
        if int(time.time()) % 50 == 0:
            q("DELETE FROM events WHERE id < (SELECT MAX(id) - 5000 FROM events)")
    except Exception:
        pass


def user_tools(u):
    try:
        return [r["tool"] for r in q("SELECT tool FROM tool_allow WHERE user=?", (u,))]
    except Exception:
        return []


def init_model_col():
    c = sqlite3.connect(DB)
    try:
        c.execute("ALTER TABLE msgs ADD COLUMN model TEXT DEFAULT ''")
    except sqlite3.OperationalError:
        pass
    c.commit()
    c.close()


def init_presets():
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS presets(id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT, name TEXT, kind TEXT, address TEXT, model TEXT, bmurl TEXT, ts REAL)")
    c.commit()
    c.close()


def init_mem():
    c = sqlite3.connect(DB)
    c.execute("CREATE TABLE IF NOT EXISTS memories(id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT, text TEXT, ts REAL)")
    for sql in ("ALTER TABLE chats ADD COLUMN summary TEXT DEFAULT ''",
                "ALTER TABLE chats ADD COLUMN summary_upto INTEGER DEFAULT 0"):
        try:
            c.execute(sql)
        except sqlite3.OperationalError:
            pass
    c.commit()
    c.close()


BG = set()
SUM_SYSTEM = ("You keep a running summary of a chat between a user and an assistant. "
              "Update the summary with the new messages. Keep names, facts, decisions and open questions. "
              "Write under 150 words. Output only the summary text.")


def summary_upto(u, cid):
    if not cid:
        return 0
    r = q("SELECT summary_upto FROM chats WHERE id=? AND user=?", (cid, u))
    return (r[0]["summary_upto"] or 0) if r else 0


def memory_block(u, cid, b):
    out = ""
    if b.get("memory") is not False:
        lines, used = [], 0
        for r in q("SELECT text FROM memories WHERE user=? ORDER BY id DESC LIMIT 30", (u,)):
            if used + len(r["text"]) > 1200:
                break
            lines.append("- " + r["text"])
            used += len(r["text"])
        if lines:
            out += "\n\nThings the user asked you to remember:\n" + "\n".join(lines)
    if cid:
        s = q("SELECT summary FROM chats WHERE id=? AND user=?", (cid, u))
        if s and (s[0]["summary"] or "").strip():
            out += "\n\nSummary of the earlier part of this chat:\n" + s[0]["summary"].strip()
    return out


async def maybe_summarize(u, cid, manual=False):
    c = cfg()
    row = q("SELECT summary, summary_upto FROM chats WHERE id=? AND user=?", (cid, u))
    if not row:
        return "no such chat"
    upto = row[0]["summary_upto"] or 0
    msgs = q("SELECT id,role,content FROM msgs WHERE chat=? AND user=? AND id>? ORDER BY id", (cid, u, upto))
    keep, used, recent = int(c["history_chars"]), 0, set()
    for m in reversed(msgs):
        used += len(m["content"])
        if used > keep:
            break
        recent.add(m["id"])
    old = [m for m in msgs if m["id"] not in recent]
    if not old:
        return "nothing to summarize yet (short chats are sent in full)"
    if not manual and sum(len(m["content"]) for m in old) < int(c.get("summary_trigger_chars", 3000)):
        return "not needed yet"
    chunk, n = [], 0
    for m in old:
        if chunk and n + len(m["content"]) > 9000:
            break
        chunk.append(m)
        n += len(m["content"])
    if LOCK.locked():
        return "model busy, try again soon"
    await LOCK.acquire()
    try:
        text = "\n".join("%s: %s" % (m["role"], m["content"][:3000]) for m in chunk)
        body = {"model": c["model"], "max_tokens": 2000, "messages": [
            {"role": "system", "content": SUM_SYSTEM},
            {"role": "user", "content": "Current summary:\n%s\n\nNew messages:\n%s\n\nWrite the updated summary." % ((row[0]["summary"] or "(none)"), text)}]}
        async with httpx.AsyncClient(timeout=httpx.Timeout(600.0, connect=5.0)) as hc:
            r = await hc.post(LMS_URL + "/chat/completions", json=body, headers={"Authorization": "Bearer " + LMS_KEY})
        out = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "")
    except Exception:
        return "model unreachable"
    finally:
        LOCK.release()
    out = out.strip()[:2000]
    if not out:
        return "the model gave no summary"
    q("UPDATE chats SET summary=?, summary_upto=? WHERE id=? AND user=?", (out, chunk[-1]["id"], cid, u))
    return "done"


def who(req):
    u = req.headers.get("x-authentik-username", "").strip()
    raw = req.headers.get("x-authentik-groups", "").replace(",", "|")
    g = [x.strip() for x in raw.split("|") if x.strip()]
    if not u:
        raise HTTPException(status_code=401, detail="no user")
    return u, g


def ev(**k):
    return "data: " + json.dumps(k) + "\n\n"


def spec(t):
    return {"type": "function", "function": {
        "name": t.name, "description": (t.description or "")[:300], "parameters": t.inputSchema}}


async def agent(hc, msgs, session, tools, out, put, srv=None):
    C = cfg()
    srv = srv or server(None)
    for rnd in range(int((out.get("opts") or {}).get("rounds") or C["max_rounds"])):
        body = {"model": srv["model"], "max_tokens": int(C["max_tokens"]), "messages": msgs}
        o = out.get("opts") or {}
        if o.get("max_tokens"):
            body["max_tokens"] = int(o["max_tokens"])
        for k in ("temperature", "top_p"):
            if k in o:
                body[k] = o[k]
        if tools:
            body["tools"] = tools
        put(ev(type="status", text="thinking (round %d)" % (rnd + 1)))
        try:
            r = await hc.post(srv["url"] + "/chat/completions", json=body, headers=srv["headers"])
            d = r.json()
        except Exception as e:
            out["error"] = "model unreachable: %s" % e
            return
        if "choices" not in d:
            out["error"] = "model error: %s" % str(d.get("error", d))[:300]
            return
        c = d["choices"][0]
        m = c["message"]
        out["usage"] = d.get("usage", {})
        if m.get("reasoning_content"):
            out["reasoning"].append(m["reasoning_content"])
        calls = m.get("tool_calls") or []
        if calls and session:
            msgs.append({"role": "assistant", "content": m.get("content") or "", "tool_calls": calls})
            for tc in calls:
                fn = tc["function"]
                try:
                    args = json.loads(fn.get("arguments") or "{}")
                except Exception:
                    args = {}
                put(ev(type="tool", name=fn["name"], args=args))
                out.setdefault("tools", []).append(fn["name"])
                try:
                    res = await session.call_tool(fn["name"], args)
                    txt = "\n".join(x.text for x in res.content if getattr(x, "text", None))
                except Exception as e:
                    txt = "tool error: %s" % e
                msgs.append({"role": "tool", "tool_call_id": tc.get("id", ""), "content": txt[:2000]})
            continue
        out["content"] = (m.get("content") or "").strip()
        return
    msgs.append({"role": "user", "content": "Tool limit reached. Answer now in plain words using what you already have. Do not call tools."})
    try:
        r = await hc.post(srv["url"] + "/chat/completions", json={"model": srv["model"], "max_tokens": int(C["max_tokens"]), "messages": msgs}, headers=srv["headers"])
        out["content"] = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    except Exception:
        pass
    if not out.get("content"):
        out["error"] = "stopped after %d tool rounds" % int(C["max_rounds"])


async def worker(cid, user, admin, msgs, evq, opts=None, sid=None, allow=None):
    global WAITING
    put = evq.put_nowait
    out = {"reasoning": [], "opts": opts or {}}
    srv = server(sid)
    try:
        if LOCK.locked():
            WAITING += 1
            put(ev(type="queued", position=WAITING))
            await LOCK.acquire()
            WAITING -= 1
        else:
            await LOCK.acquire()
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(900.0)) as hc:
                if admin and allow != []:
                    async with mcp_client(MCP_URL, headers={"Authorization": "Bearer " + MCP_KEY}) as (r, w, _):
                        async with ClientSession(r, w) as s:
                            await s.initialize()
                            tools = [spec(t) for t in (await s.list_tools()).tools if allow is None or t.name in allow]
                            await agent(hc, msgs, s, tools, out, put, srv)
                else:
                    await agent(hc, msgs, None, None, out, put, srv)
        finally:
            LOCK.release()
    except Exception as e:
        out["error"] = "server error: %s" % e
    reasoning = "\n\n".join(out["reasoning"])
    if out.get("error"):
        reply = "(no reply: %s)" % out["error"]
    elif out.get("content"):
        reply = strip_name(out["content"], srv["label"])
    else:
        reply = "(no answer: the model used its whole output limit while thinking)"
    q("INSERT INTO msgs(chat,user,role,content,reasoning,ts,model) VALUES(?,?,?,?,?,?,?)",
      (cid, user, "assistant", reply, reasoning, time.time(), srv["label"]))
    log_ev(user, "error" if out.get("error") else "reply", "%s | tools=%s | prompt_tokens=%s | %s" % (srv["label"], ",".join(out.get("tools", [])) or "-", (out.get("usage") or {}).get("prompt_tokens"), str(out.get("error") or "")[:200]))
    bg = asyncio.create_task(maybe_summarize(user, cid))
    BG.add(bg)
    bg.add_done_callback(BG.discard)
    put(ev(type="done", content=reply, reasoning=reasoning, error=bool(out.get("error")),
           prompt_tokens=out.get("usage", {}).get("prompt_tokens")))
    put(None)


app = FastAPI()
init()
init_mem()
init_presets()
init_model_col()
init_admin()
app.mount("/static", NoCacheStatic(directory=os.path.join(HERE, "static")), name="static")


@app.get("/")
def index():
    d = os.path.join(HERE, "static")
    h = hashlib.md5()
    for name in sorted(os.listdir(d)):
        fp = os.path.join(d, name)
        if name != "index.html" and os.path.isfile(fp):
            with open(fp, "rb") as fh:
                h.update(fh.read())
    with open(os.path.join(d, "index.html")) as f:
        html = f.read().replace("__V__", h.hexdigest()[:8])
    return HTMLResponse(html, headers={"Cache-Control": "no-cache"})


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    u, g = who(request)
    return {"user": u, "groups": g, "admin": ADMIN_GROUP in g}


async def mcp_call(fn):
    async with mcp_client(MCP_URL, headers={"Authorization": "Bearer " + MCP_KEY}) as (r, w, _):
        async with ClientSession(r, w) as s:
            await s.initialize()
            return await fn(s)


@app.get("/api/tools")
async def tools_list(request: Request):
    u, g = who(request)
    ua = None if ADMIN_GROUP in g else user_tools(u)
    if ua is not None and not ua:
        return []

    async def f(s):
        return [spec(t) for t in (await s.list_tools()).tools if ua is None or t.name in ua]

    try:
        return await mcp_call(f)
    except Exception as e:
        raise HTTPException(status_code=502, detail="tool server unreachable: %s" % e)


@app.post("/api/tools/call")
async def tools_call(request: Request):
    u, g = who(request)
    b = await request.json()
    name = str(b.get("name") or "")
    if ADMIN_GROUP not in g and name not in user_tools(u):
        raise HTTPException(status_code=403, detail="no tools for this user")
    args = b.get("arguments") or {}
    if not isinstance(args, dict):
        raise HTTPException(status_code=400, detail="arguments must be an object")

    async def f(s):
        if name not in [t.name for t in (await s.list_tools()).tools]:
            return None
        res = await s.call_tool(name, args)
        return "\n".join(x.text for x in res.content if getattr(x, "text", None))[:2000]

    ok, out = False, ""
    try:
        txt = await mcp_call(f)
        if txt is None:
            out = "unknown tool"
        else:
            ok, out = True, txt
    except Exception as e:
        out = "tool error: %s" % e
    log_ev(u, "tool", "%s %s ok=%s" % (name, json.dumps(args)[:200], ok))
    q("INSERT INTO tool_log(user,name,args,ok,ts) VALUES(?,?,?,?,?)",
      (u, name[:80], json.dumps(args)[:500], 1 if ok else 0, time.time()))
    return {"ok": ok, "result": out}


REPO_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,95}/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$")
FILE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,150}\.gguf$")


def clamp_opts(P):
    c = cfg()
    o = {}

    def num(key, lo, hi, cast):
        v = P.get(key)
        if v is None or v == "":
            return
        try:
            v = cast(v)
        except Exception:
            return
        if v != v:
            return
        o[key] = max(lo, min(hi, v))

    num("temperature", 0.1, 2.0, float)
    num("top_p", 0.05, 1.0, float)
    num("max_tokens", 64, int(c.get("max_tokens_cap", 6000)), int)
    num("history_chars", 1000, int(c.get("history_chars_cap", 16000)), int)
    num("rounds", 1, 8, int)
    return o


HF = "https://huggingface.co"
HF_CACHE = {}
HF_HITS = {}
HF_SORTS = {"downloads": "downloads", "likes": "likes", "trending": "trendingScore", "newest": "lastModified"}
SPLIT_RE = re.compile(r"-\d{5}-of-\d{5}\.gguf$", re.I)
QUANT_RE = re.compile(r"(IQ\d[A-Za-z0-9_]*|Q\d[A-Za-z0-9_]*|BF16|F16|F32)", re.I)


def hf_rate(user):
    now = time.time()
    hits = [t for t in HF_HITS.get(user, []) if now - t < 60]
    if len(hits) >= 30:
        raise HTTPException(status_code=429, detail="too many lookups, wait a minute")
    hits.append(now)
    HF_HITS[user] = hits


async def hf_get(path, params=None):
    key = path + "?" + json.dumps(params or {}, sort_keys=True)
    hit = HF_CACHE.get(key)
    if hit and time.time() - hit[0] < 300:
        return hit[1]
    try:
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": "olibot-chat"}) as hc:
            r = await hc.get(HF + path, params=params)
    except Exception as e:
        raise HTTPException(status_code=502, detail="Hugging Face unreachable: %s" % e)
    if r.status_code != 200:
        raise HTTPException(status_code=502, detail="Hugging Face answered HTTP %d" % r.status_code)
    data = r.json()
    if len(HF_CACHE) > 200:
        HF_CACHE.clear()
    HF_CACHE[key] = (time.time(), data)
    return data


@app.get("/api/hf/search")
async def hf_search(request: Request, q: str = "", sort: str = "downloads"):
    u, _ = who(request)
    q = q.strip()[:80]
    if not re.match(r"^[\w .:/+-]*$", q):
        raise HTTPException(status_code=400, detail="bad search text")
    hf_rate(u)
    params = {"filter": "gguf", "sort": HF_SORTS.get(sort, "downloads"), "direction": -1, "limit": 20}
    if q:
        params["search"] = q
    data = await hf_get("/api/models", params)
    out = []
    for m in data if isinstance(data, list) else []:
        mid = m.get("id") or m.get("modelId") or ""
        if not REPO_RE.match(mid):
            continue
        out.append({"id": mid, "downloads": m.get("downloads", 0), "likes": m.get("likes", 0),
                    "gated": bool(m.get("gated"))})
    return out


@app.get("/api/hf/files")
async def hf_files(request: Request, repo: str = ""):
    u, _ = who(request)
    if not REPO_RE.match(repo) or ".." in repo:
        raise HTTPException(status_code=400, detail="bad repo name")
    hf_rate(u)
    try:
        data = await hf_get("/api/models/%s/tree/main" % repo)
    except HTTPException:
        info = await hf_get("/api/models/%s" % repo, {"blobs": "true"})
        data = [{"type": "file", "path": x.get("rfilename"), "size": x.get("size")} for x in (info.get("siblings") or [])]
    out = []
    for f in data if isinstance(data, list) else []:
        path = str(f.get("path") or "")
        if f.get("type") != "file" or "/" in path or not FILE_RE.match(path):
            continue
        size = f.get("size") or (f.get("lfs") or {}).get("size") or 0
        qm = QUANT_RE.findall(path[:-5])
        out.append({"name": path, "size": int(size), "quant": qm[-1].upper() if qm else "",
                    "split": bool(SPLIT_RE.search(path)), "mmproj": "mmproj" in path.lower()})
    out.sort(key=lambda x: x["size"])
    gated = False
    try:
        info = await hf_get("/api/models/%s" % repo)
        gated = bool(info.get("gated"))
    except HTTPException:
        pass
    return {"gated": gated, "files": out}


@app.get("/api/hf/check")
async def hf_check(request: Request, repo: str = "", file: str = ""):
    u, _ = who(request)
    if not REPO_RE.match(repo) or not FILE_RE.match(file) or ".." in repo or ".." in file:
        raise HTTPException(status_code=400, detail="bad repo or file name")
    hf_rate(u)
    try:
        async with httpx.AsyncClient(timeout=15.0, headers={"User-Agent": "olibot-chat"}) as hc:
            r = await hc.head("%s/%s/resolve/main/%s" % (HF, repo, file))
    except Exception as e:
        raise HTTPException(status_code=502, detail="Hugging Face unreachable: %s" % e)
    code = r.status_code
    if code in (200, 301, 302, 307, 308):
        state = "ok"
    elif code in (401, 403):
        state = "login"
    elif code == 404:
        state = "missing"
    else:
        state = "error"
    return {"state": state, "code": code}


@app.get("/api/model/status")
async def model_status(request: Request):
    who(request)
    c = cfg()
    res = []
    for s in server_list():
        ok = False
        try:
            async with httpx.AsyncClient(timeout=4.0) as hc:
                r = await hc.get(s["url"] + "/models", headers=s["headers"])
            ok = r.status_code == 200
        except Exception:
            ok = False
        res.append({"id": s["id"], "label": s["label"], "model": s["model"], "ok": ok, "vision": s.get("vision", False)})
    return {"ok": res[0]["ok"], "model": res[0]["model"], "label": res[0]["label"], "servers": res}


from fastapi.responses import JSONResponse as _JR


def _preset_clean(d):
    name = str(d.get("name", "")).strip()[:40]
    kind = str(d.get("kind", ""))
    addr = str(d.get("address", "")).strip()[:300]
    model = str(d.get("model", "")).strip()[:200]
    bm = str(d.get("bmurl", "")).strip()[:500]
    if not name:
        return None, "name is required"
    if kind == "browser":
        if not bm.startswith("https://huggingface.co/"):
            return None, "browser preset needs a Hugging Face file address"
        addr = ""
    elif kind == "endpoint":
        if not (addr.startswith("http://") or addr.startswith("https://")):
            return None, "address must start with http:// or https://"
        bm = ""
    else:
        return None, "kind must be browser or endpoint"
    return (name, kind, addr, model, bm), ""


@app.get("/api/presets")
def presets_list(request: Request):
    u, g = who(request)
    return [dict(r) for r in q("SELECT id,name,kind,address,model,bmurl FROM presets WHERE user=? ORDER BY id", (u,))]


@app.post("/api/presets")
async def presets_save(request: Request):
    u, g = who(request)
    try:
        d = await request.json()
    except Exception:
        return _JR({"error": "bad json"}, status_code=400)
    if not isinstance(d, dict):
        return _JR({"error": "bad json"}, status_code=400)
    v, err = _preset_clean(d)
    if not v:
        return _JR({"error": err}, status_code=400)
    pid = d.get("id")
    if pid is not None:
        if not isinstance(pid, int) or not q("SELECT id FROM presets WHERE id=? AND user=?", (pid, u)):
            return _JR({"error": "not found"}, status_code=404)
        q("UPDATE presets SET name=?,kind=?,address=?,model=?,bmurl=?,ts=? WHERE id=? AND user=?", v + (time.time(), pid, u))
        return {"id": pid}
    if q("SELECT COUNT(*) AS n FROM presets WHERE user=?", (u,))[0]["n"] >= 20:
        return _JR({"error": "limit of 20 presets"}, status_code=400)
    q("INSERT INTO presets(name,kind,address,model,bmurl,user,ts) VALUES(?,?,?,?,?,?,?)", v + (u, time.time()))
    r = q("SELECT id FROM presets WHERE user=? ORDER BY id DESC LIMIT 1", (u,))
    return {"id": r[0]["id"]}


@app.delete("/api/presets/{pid}")
def presets_del(pid: int, request: Request):
    u, g = who(request)
    q("DELETE FROM presets WHERE id=? AND user=?", (pid, u))
    return {"ok": True}


@app.get("/api/memories")
def mem_list(request: Request):
    u, _ = who(request)
    return [dict(r) for r in q("SELECT id,text,ts FROM memories WHERE user=? ORDER BY id DESC LIMIT 200", (u,))]


@app.post("/api/memories")
async def mem_add(request: Request):
    u, _ = who(request)
    b = await request.json()
    t = str(b.get("text") or "").strip()[:300]
    if not t:
        raise HTTPException(status_code=400, detail="empty")
    if q("SELECT COUNT(*) AS n FROM memories WHERE user=?", (u,))[0]["n"] >= 100:
        raise HTTPException(status_code=400, detail="memory is full (100 items). Delete some first.")
    q("INSERT INTO memories(user,text,ts) VALUES(?,?,?)", (u, t, time.time()))
    return {"ok": True}


@app.delete("/api/memories/{mid}")
def mem_del(mid: int, request: Request):
    u, _ = who(request)
    q("DELETE FROM memories WHERE id=? AND user=?", (mid, u))
    return {"ok": True}


@app.get("/api/chats/{cid}/summary")
def sum_get(cid: str, request: Request):
    u, _ = who(request)
    r = q("SELECT summary,summary_upto FROM chats WHERE id=? AND user=?", (cid, u))
    if not r:
        raise HTTPException(status_code=404, detail="no such chat")
    return {"summary": r[0]["summary"] or "", "upto": r[0]["summary_upto"] or 0}


@app.put("/api/chats/{cid}/summary")
async def sum_put(cid: str, request: Request):
    u, _ = who(request)
    b = await request.json()
    if not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
        raise HTTPException(status_code=404, detail="no such chat")
    t = str(b.get("summary") or "").strip()[:2000]
    q("UPDATE chats SET summary=? WHERE id=? AND user=?", (t, cid, u))
    if not t:
        q("UPDATE chats SET summary_upto=0 WHERE id=? AND user=?", (cid, u))
    return {"ok": True}


@app.post("/api/chats/{cid}/summarize")
async def sum_now(cid: str, request: Request):
    u, _ = who(request)
    if not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
        raise HTTPException(status_code=404, detail="no such chat")
    return {"result": await maybe_summarize(u, cid, manual=True)}


@app.post("/api/context")
async def api_context(request: Request):
    u, _ = who(request)
    b = await request.json()
    cid = b.get("chat_id") or ""
    if cid and not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
        raise HTTPException(status_code=404, detail="no such chat")
    P = b.get("params")
    opts = clamp_opts(P if isinstance(P, dict) else {})
    limit = int(opts.get("history_chars") or cfg()["history_chars"])
    cloud = bool(b.get("cloud"))
    hist, used = [], 0
    if cid:
        for r in q("SELECT role,content FROM msgs WHERE chat=? AND user=? AND id>? ORDER BY id DESC", (cid, u, 0 if cloud else summary_upto(u, cid))):
            used += len(r["content"])
            if used > limit:
                break
            hist.append({"role": r["role"], "content": r["content"]})
    hist.reverse()
    while hist and hist[0]["role"] != "user":
        hist.pop(0)
    sysp = cfg()["system_prompt"]
    extra = str(b.get("system_text") or "").strip()[:4000]
    mode = b.get("system_mode")
    if extra and mode == "append":
        sysp = sysp + "\n\n" + extra
    elif extra and mode == "replace":
        sysp = extra
    if not cloud:
        sysp += memory_block(u, cid, b)
    return {"messages": [{"role": "system", "content": sysp}] + hist}


@app.get("/api/setup/termux")
def setup_termux(request: Request, repo: str = "", file: str = ""):
    who(request)
    if not REPO_RE.match(repo) or not FILE_RE.match(file) or ".." in repo or ".." in file:
        raise HTTPException(status_code=400, detail="bad repo or file name")
    with open(os.path.join(HERE, "setup", "termux.sh")) as f:
        script = f.read()
    return PlainTextResponse(script.replace("__REPO__", repo).replace("__FILE__", file))


@app.get("/api/config")
def api_config(request: Request):
    who(request)
    c = cfg()
    return {"system_prompt": c["system_prompt"], "history_chars": c["history_chars"],
            "max_tokens": c["max_tokens"], "max_rounds": c["max_rounds"],
            "context_tokens": c.get("context_tokens", 5000),
            "device_limits": c.get("device_limits", {}), "recommended": c.get("recommended", []),
            "model": c["model"], "server_label": c.get("server_label", "Homelab server"),
            "search_url": c.get("search_url", "https://duckduckgo.com/?q={q}"),
            "trusted_hosts": c.get("trusted_hosts", [".example.com", ".ts.net"])}


@app.post("/api/chat/save")
async def chat_save(request: Request):
    u, g = who(request)
    b = await request.json()
    role = b.get("role")
    if role not in ("user", "assistant"):
        raise HTTPException(status_code=400, detail="bad role")
    content = str(b.get("content") or "")[:20000]
    reasoning = str(b.get("reasoning") or "")[:20000]
    cid = b.get("chat_id") or ""
    if cid:
        if not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
            raise HTTPException(status_code=404, detail="no such chat")
        q("UPDATE chats SET ts=? WHERE id=? AND user=?", (time.time(), cid, u))
    else:
        cid = uuid.uuid4().hex[:12]
        q("INSERT INTO chats(id,user,title,ts) VALUES(?,?,?,?)", (cid, u, content[:40] or "chat", time.time()))
    mdl = str(b.get("model") or "")[:80] if role == "assistant" else ""
    q("INSERT INTO msgs(chat,user,role,content,reasoning,ts,model) VALUES(?,?,?,?,?,?,?)",
      (cid, u, role, content, reasoning, time.time(), mdl))
    if role == "assistant":
        bg = asyncio.create_task(maybe_summarize(u, cid))
        BG.add(bg)
        bg.add_done_callback(BG.discard)
    return {"chat_id": cid}


@app.get("/api/chats")
def chats(request: Request):
    u, _ = who(request)
    return [dict(r) for r in q("SELECT id,title,ts FROM chats WHERE user=? ORDER BY ts DESC LIMIT 100", (u,))]


@app.get("/api/chats/{cid}")
def chat_get(cid: str, request: Request):
    u, _ = who(request)
    return [dict(r) for r in q("SELECT role,content,reasoning,model FROM msgs WHERE chat=? AND user=? ORDER BY id", (cid, u))]


@app.delete("/api/chats/{cid}")
def chat_del(cid: str, request: Request):
    u, _ = who(request)
    q("DELETE FROM msgs WHERE chat=? AND user=?", (cid, u))
    q("DELETE FROM chats WHERE id=? AND user=?", (cid, u))
    return {"ok": True}


ARENA_TOOLS = {"cluster_query", "get_guest", "repo_list", "repo_read", "repo_search", "repo_log"}
ARENA_SYS = ("You are %s, one of two assistants in a team in a homelab chat. The other is %s. "
             "An admin asks questions and may ask the team to continue. Read the transcript, then give your own short reply. "
             "Add something new, correct a mistake, or say you agree in one line. Do not repeat the other assistant. "
             "You may use the read-only tools cluster_query, get_guest, repo_list, repo_read, repo_search and repo_log. Use the repo tools for questions about files in the git repo. Never invent tool arguments. You cannot change anything.")


async def arena_worker(srv, msgs, evq, save=None, allow=None):
    put = evq.put_nowait
    out = {"reasoning": [], "opts": {}}
    try:
        if LOCK.locked():
            put(ev(type="queued", position=1))
        async with LOCK:
            async with httpx.AsyncClient(timeout=httpx.Timeout(900.0)) as hc:
                async with mcp_client(MCP_URL, headers={"Authorization": "Bearer " + MCP_KEY}) as (r, w, _):
                    async with ClientSession(r, w) as s:
                        await s.initialize()
                        tools = [spec(t) for t in (await s.list_tools()).tools if t.name in ARENA_TOOLS and (allow is None or t.name in allow)]
                        await agent(hc, msgs, s, tools, out, put, srv)
    except Exception as e:
        out["error"] = "server error: %s" % e
    if out.get("error"):
        reply = "(no reply: %s)" % out["error"]
    else:
        reply = strip_name(out.get("content") or "", srv["label"]) or "(no answer: the model used its whole output limit while thinking)"
    if save and not out.get("error"):
        q("INSERT INTO msgs(chat,user,role,content,reasoning,ts,model) VALUES(?,?,?,?,?,?,?)",
          (save[0], save[1], "assistant", reply, "", time.time(), srv["label"]))
    put(ev(type="done", content=reply, reasoning="\n\n".join(out["reasoning"]), error=bool(out.get("error")), prompt_tokens=out.get("usage", {}).get("prompt_tokens")))
    put(None)


def need_admin(request):
    u, g = who(request)
    if ADMIN_GROUP not in g:
        raise HTTPException(status_code=403, detail="admin only")
    return u


CLIENTERR = {}


@app.post("/api/clienterr")
async def clienterr(request: Request):
    u, g = who(request)
    now = time.time()
    hits = [t for t in CLIENTERR.get(u, []) if now - t < 60]
    if len(hits) >= 20:
        return {"ok": False}
    hits.append(now)
    CLIENTERR[u] = hits
    try:
        b = await request.json()
    except Exception:
        b = {}
    log_ev(u, "page", str((b or {}).get("msg") or "")[:600])
    return {"ok": True}


@app.get("/api/admin/usage")
def admin_usage(request: Request):
    need_admin(request)
    users = [dict(r) for r in q("SELECT user, SUM(role='user') AS asked, SUM(role='assistant') AS answered, MAX(ts) AS last FROM msgs GROUP BY user")]
    tools = {r["user"]: dict(r) for r in q("SELECT user, COUNT(*) AS n, SUM(ok) AS okn FROM tool_log GROUP BY user")}
    for x in users:
        t = tools.get(x["user"]) or {}
        x["tool_calls"] = t.get("n", 0)
    models = [dict(r) for r in q("SELECT model, COUNT(*) AS n FROM msgs WHERE role='assistant' AND COALESCE(model,'')!='' GROUP BY model ORDER BY n DESC")]
    return {"users": users, "models": models}


@app.get("/api/admin/users")
def admin_users(request: Request):
    need_admin(request)
    names = [r["user"] for r in q("SELECT user FROM msgs UNION SELECT user FROM tool_allow UNION SELECT user FROM tool_log")]
    return [{"user": n, "tools": user_tools(n)} for n in sorted(set(x for x in names if x))]


JOURNAL_UNITS = {"llama-server", "localai-mcp", "localai-chat"}


@app.get("/api/admin/journal")
def admin_journal(request: Request, unit: str = "", lines: int = 200):
    need_admin(request)
    if unit not in JOURNAL_UNITS:
        raise HTTPException(status_code=400, detail="unit not allowed")
    n = max(10, min(int(lines), 500))
    try:
        r = subprocess.run(["journalctl", "-u", unit, "-n", str(n), "--no-pager", "-o", "short-iso", "-r"],
                           capture_output=True, text=True, timeout=10)
        txt = (r.stdout or r.stderr or "").strip()
    except Exception as e:
        txt = "could not read the journal: %s" % e
    return {"unit": unit, "text": txt[:60000] or "(empty)"}


@app.get("/api/admin/events")
def admin_events(request: Request, kind: str = "", user: str = "", limit: int = 200):
    need_admin(request)
    sql, args = "SELECT id,ts,user,kind,detail FROM events WHERE 1=1", []
    if kind:
        sql += " AND kind=?"
        args.append(kind[:20])
    if user:
        sql += " AND user=?"
        args.append(user[:80])
    sql += " ORDER BY id DESC LIMIT ?"
    args.append(max(1, min(int(limit), 500)))
    return [dict(r) for r in q(sql, tuple(args))]


@app.post("/api/admin/tools")
async def admin_tools(request: Request):
    me_ = need_admin(request)
    b = await request.json()
    user = str(b.get("user") or "").strip()[:80]
    tool = str(b.get("tool") or "").strip()[:40]
    if not user or not tool or not tool.replace("_", "").isalnum():
        raise HTTPException(status_code=400, detail="bad user or tool")
    if b.get("allow"):
        q("INSERT OR IGNORE INTO tool_allow(user,tool) VALUES(?,?)", (user, tool))
    else:
        q("DELETE FROM tool_allow WHERE user=? AND tool=?", (user, tool))
    log_ev(me_, "admin", "tool %s for %s: %s" % (tool, user, "on" if b.get("allow") else "off"))
    return {"user": user, "tools": user_tools(user)}


@app.post("/api/arena")
async def arena(request: Request):
    u, g = who(request)
    if ADMIN_GROUP not in g:
        raise HTTPException(status_code=403, detail="admin only")
    b = await request.json()
    srv = server(str(b.get("server") or ""))
    others = [str(x)[:60] for x in b["others"]][:6] if isinstance(b.get("others"), list) else []
    other = ", ".join(others) or next((x["label"] for x in server_list() if x["id"] != srv["id"]), "another model")
    tr = b.get("transcript")
    if not isinstance(tr, list) or not tr:
        raise HTTPException(status_code=400, detail="empty transcript")
    lines = ["%s: %s" % (str(e.get("who", "?"))[:40], str(e.get("text", ""))[:2000]) for e in tr[-20:] if isinstance(e, dict)]
    body = "\n\n".join(lines)[-7000:]
    sysx = ARENA_SYS % (srv["label"], other) + memory_block(u, str(b.get("chat_id") or ""), b) + " Never start your reply with your own name. Tools switched on for you: " + (", ".join(str(x) for x in b["tools"][:20]) if isinstance(b.get("tools"), list) and b["tools"] else "none") + "."
    msgs = [{"role": "system", "content": sysx},
            {"role": "user", "content": "Transcript so far:\n\n" + body + "\n\nYour turn, " + srv["label"] + "."}]
    evq = asyncio.Queue()
    cid = str(b.get("chat_id") or "")
    if cid and not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
        raise HTTPException(status_code=404, detail="no such chat")
    allow = [str(x) for x in b["tools"]][:20] if isinstance(b.get("tools"), list) else None
    t = asyncio.create_task(arena_worker(srv, msgs, evq, (cid, u) if cid else None, allow))
    TASKS.add(t)
    t.add_done_callback(TASKS.discard)

    async def gen():
        while True:
            try:
                e = await asyncio.wait_for(evq.get(), 15)
            except asyncio.TimeoutError:
                yield ": ping\n\n"
                continue
            if e is None:
                break
            yield e

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/chat")
async def chat(request: Request):
    u, g = who(request)
    b = await request.json()
    text = (b.get("text") or "").strip()[:8000]
    if not text:
        raise HTTPException(status_code=400, detail="empty")
    cid = b.get("chat_id") or ""
    if cid:
        if not q("SELECT 1 FROM chats WHERE id=? AND user=?", (cid, u)):
            raise HTTPException(status_code=404, detail="no such chat")
        q("UPDATE chats SET ts=? WHERE id=? AND user=?", (time.time(), cid, u))
    else:
        cid = uuid.uuid4().hex[:12]
        q("INSERT INTO chats(id,user,title,ts) VALUES(?,?,?,?)", (cid, u, text[:40], time.time()))
    hist, used = [], 0
    P = b.get("params")
    opts = clamp_opts(P if isinstance(P, dict) else {})
    limit = int(opts.get("history_chars") or cfg()["history_chars"])
    for r in q("SELECT role,content FROM msgs WHERE chat=? AND user=? AND id>? ORDER BY id DESC", (cid, u, summary_upto(u, cid))):
        used += len(r["content"])
        if used > limit:
            break
        hist.append({"role": r["role"], "content": r["content"]})
    hist.reverse()
    while hist and hist[0]["role"] != "user":
        hist.pop(0)
    q("INSERT INTO msgs(chat,user,role,content,reasoning,ts) VALUES(?,?,?,?,?,?)",
      (cid, u, "user", text, "", time.time()))
    sysp = cfg()["system_prompt"]
    extra = str(b.get("system_text") or "").strip()[:4000]
    mode = b.get("system_mode")
    if extra and mode == "append":
        sysp = sysp + "\n\n" + extra
    elif extra and mode == "replace":
        sysp = extra
    sysp += memory_block(u, cid, b)
    srv0 = server(str(b.get("server") or ""))
    gl = [str(x)[:60] for x in b["guests"]][:6] if isinstance(b.get("guests"), list) else []
    sysp += "\n\nYou are %s." % srv0["label"]
    if gl:
        sysp += " Other models in this chat: %s. Reply only as yourself and never start your reply with your own name." % ", ".join(gl)
    if isinstance(b.get("tools"), list):
        sysp += " Tools switched on for you: %s." % (", ".join(str(x) for x in b["tools"][:20]) or "none")
    msgs = [{"role": "system", "content": sysp}] + hist + [{"role": "user", "content": text}]
    imgs = [x for x in (b.get("images") or []) if isinstance(x, str) and x.startswith("data:image/") and len(x) < 600000][:1]
    if imgs and server(str(b.get("server") or "")).get("vision"):
        msgs[-1]["content"] = [{"type": "text", "text": text}] + [{"type": "image_url", "image_url": {"url": x}} for x in imgs]
    evq = asyncio.Queue()
    allow = [str(x) for x in b["tools"]][:20] if isinstance(b.get("tools"), list) else None
    if ADMIN_GROUP not in g:
        ua = user_tools(u)
        allow = [x for x in (allow if allow is not None else ua) if x in ua]
    t = asyncio.create_task(worker(cid, u, ADMIN_GROUP in g or bool(allow), msgs, evq, opts, str(b.get("server") or ""), allow))
    TASKS.add(t)
    t.add_done_callback(TASKS.discard)

    async def gen():
        yield ev(type="chat", chat_id=cid)
        while True:
            try:
                e = await asyncio.wait_for(evq.get(), 15)
            except asyncio.TimeoutError:
                yield ": ping\n\n"
                continue
            if e is None:
                break
            yield e

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8090, log_level="warning")
