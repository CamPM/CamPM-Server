import json
import sqlite3
import httpx

B = "http://127.0.0.1:8090"
H = {"X-authentik-username": "selftest", "X-authentik-groups": "home admins|home users"}
print("health:", httpx.get(B + "/api/health").status_code)
print("no user, /api/me:", httpx.get(B + "/api/me").status_code)
print("me:", httpx.get(B + "/api/me", headers=H).json())
print("other user sees chats:", httpx.get(B + "/api/chats", headers={"X-authentik-username": "other"}).json())
with httpx.stream("POST", B + "/api/chat", headers=H, timeout=900,
                  json={"text": "Which guests are running on Homelab? Use the tool."}) as r:
    print("chat status:", r.status_code)
    for line in r.iter_lines():
        if line.startswith("data: "):
            e = json.loads(line[6:])
            if e.get("reasoning"):
                e["reasoning"] = e["reasoning"][:150]
            print(json.dumps(e)[:500])
c = sqlite3.connect("/var/lib/localai-chat/chat.db")
c.execute("DELETE FROM msgs WHERE user='selftest'")
c.execute("DELETE FROM chats WHERE user='selftest'")
c.commit()
print("selftest rows removed")
print("page:", httpx.get(B + "/").status_code, "| css:", httpx.get(B + "/static/style.css").status_code, "| js:", httpx.get(B + "/static/app.js").status_code)
pg_text = httpx.get(B + "/").text
print("page has settings and setup:", "scr-settings" in pg_text, "scr-setup" in pg_text)
print("page has menu:", "scr-menu" in pg_text)

A = {"X-authentik-username": "selftest", "X-authentik-groups": "home admins"}
N = {"X-authentik-username": "selftest-user", "X-authentik-groups": "home users"}
print("tools admin:", [t["function"]["name"] for t in httpx.get(B + "/api/tools", headers=A, timeout=30).json()])
print("tools non-admin:", httpx.get(B + "/api/tools", headers=N).json())
print("tools no user:", httpx.get(B + "/api/tools").status_code)
r = httpx.post(B + "/api/tools/call", headers=A, timeout=60, json={"name": "cluster_query", "arguments": {"topic": "status"}}).json()
print("call ok:", r["ok"], "|", r["result"][:80].replace("\n", " / "))
print("call unknown tool:", httpx.post(B + "/api/tools/call", headers=A, timeout=60, json={"name": "nope", "arguments": {}}).json())
print("call as non-admin:", httpx.post(B + "/api/tools/call", headers=N, json={"name": "cluster_query", "arguments": {"topic": "status"}}).status_code)
print("call bad arguments:", httpx.post(B + "/api/tools/call", headers=A, json={"name": "cluster_query", "arguments": "x"}).status_code)
d = sqlite3.connect("/var/lib/localai-chat/chat.db")
d.execute("DELETE FROM tool_log WHERE user IN ('selftest','selftest-user')")
d.commit()
print("tool_log rows removed")
print("config keys:", sorted(httpx.get(B + "/api/config", headers=A).json()))
s1 = httpx.post(B + "/api/chat/save", headers=A, json={"role": "user", "content": "save test"}).json()
print("save new chat:", bool(s1.get("chat_id")))
print("save to own chat:", httpx.post(B + "/api/chat/save", headers=A, json={"chat_id": s1["chat_id"], "role": "assistant", "content": "ok", "reasoning": "r"}).status_code)
print("save to another user's chat:", httpx.post(B + "/api/chat/save", headers=N, json={"chat_id": s1["chat_id"], "role": "user", "content": "x"}).status_code)
print("save bad role:", httpx.post(B + "/api/chat/save", headers=A, json={"role": "system", "content": "x"}).status_code)
print("saved roles:", [m["role"] for m in httpx.get(B + "/api/chats/" + s1["chat_id"], headers=A).json()])
d.execute("DELETE FROM msgs WHERE user IN ('selftest','selftest-user')")
d.execute("DELETE FROM chats WHERE user IN ('selftest','selftest-user')")
d.commit()
print("save-test rows removed")
pg = httpx.get(B + "/").text
print("page version stamp:", "app.js?v=" in pg and "__V__" not in pg)
js = httpx.get(B + "/static/app.js")
print("app.js is new:", "devFetch" in js.text, "| cache-control:", js.headers.get("cache-control"))
import sys
sys.path.insert(0, "/opt/localai-chat")
import app as chatapp
print("clamp:", chatapp.clamp_opts({"temperature": 99, "max_tokens": 10**9, "top_p": "x", "history_chars": 5, "rounds": 100}))
r = httpx.get(B + "/api/setup/termux", params={"repo": "owner/name", "file": "m-Q4_K_M.gguf"}, headers=A)
print("setup script:", r.status_code, "| filled:", "owner/name" in r.text and "__REPO__" not in r.text and "__FILE__" not in r.text, "| lines:", r.text.count("\n"))
for repo, file in (("a/../b", "m.gguf"), ("owner/name", "m.gguf;id"), ("owner/name", "m.txt"), ("", "")):
    print("setup bad", repr(repo), repr(file), httpx.get(B + "/api/setup/termux", params={"repo": repo, "file": file}, headers=A).status_code)
print("setup no user:", httpx.get(B + "/api/setup/termux", params={"repo": "owner/name", "file": "m.gguf"}).status_code)
print("page has settings and setup:", "sysmode" in httpx.get(B + "/").text, "scr-setup" in httpx.get(B + "/").text)
r = httpx.get(B + "/api/hf/search", params={"q": "qwen", "sort": "downloads"}, headers=A, timeout=30)
res = r.json() if r.status_code == 200 else []
print("hf search:", r.status_code, "| results:", len(res), "| first:", res[0]["id"] if res else None)
if res:
    r2 = httpx.get(B + "/api/hf/files", params={"repo": res[0]["id"]}, headers=A, timeout=30)
    fo = r2.json() if r2.status_code == 200 else {}
    fl = fo.get("files", [])
    print("hf files:", r2.status_code, "| ggufs:", len(fl), "| first:", fl[0] if fl else None)
print("hf bad search:", httpx.get(B + "/api/hf/search", params={"q": "a;b"}, headers=A).status_code)
print("hf bad repo:", httpx.get(B + "/api/hf/files", params={"repo": "a/../b"}, headers=A).status_code)
print("hf no user:", httpx.get(B + "/api/hf/search", params={"q": "qwen"}).status_code)
print("config has limits:", sorted(httpx.get(B + "/api/config", headers=A).json().get("device_limits", {})))
print("page has browser:", "hfq" in httpx.get(B + "/").text)
r3 = httpx.get(B + "/api/hf/check", params={"repo": "google/gemma-3-4b-it-qat-q4_0-gguf", "file": "gemma-3-4b-it-q4_0.gguf"}, headers=A, timeout=30)
print("hf check gated file:", r3.status_code, r3.json() if r3.status_code == 200 else "")
print("hf check bad name:", httpx.get(B + "/api/hf/check", params={"repo": "a/b", "file": "x.gguf;id"}, headers=A).status_code)
print("hf check no user:", httpx.get(B + "/api/hf/check", params={"repo": "a/b", "file": "x.gguf"}).status_code)
ms = httpx.get(B + "/api/model/status", headers=A, timeout=15)
print("model status:", ms.status_code, ms.json() if ms.status_code == 200 else "")
print("model status no user:", httpx.get(B + "/api/model/status").status_code)
print("page has menu:", all(k in httpx.get(B + "/").text for k in ("scr-models", "scr-find", "card-server", "lookram")))

import time
print("== memory")
N = {"X-authentik-username": "selftest-user", "X-authentik-groups": "home users"}
print("add memory:", httpx.post(B + "/api/memories", headers=A, json={"text": "Prefers short answers."}).status_code)
print("add empty memory:", httpx.post(B + "/api/memories", headers=A, json={"text": "  "}).status_code)
ml = httpx.get(B + "/api/memories", headers=A).json()
print("memories now:", [x["text"] for x in ml])
print("other user sees:", httpx.get(B + "/api/memories", headers=N).json())
print("other user delete:", httpx.delete(B + "/api/memories/%d" % ml[0]["id"], headers=N).status_code, "| still there:", len(httpx.get(B + "/api/memories", headers=A).json()))
c1 = httpx.post(B + "/api/chat/save", headers=A, json={"role": "user", "content": "context test"}).json()["chat_id"]
print("summary put:", httpx.put(B + "/api/chats/%s/summary" % c1, headers=A, json={"summary": "The user is testing."}).status_code)
cx = httpx.post(B + "/api/context", headers=A, json={"chat_id": c1}).json()["messages"]
print("context roles:", [m["role"] for m in cx], "| has memory:", "Prefers short answers" in cx[0]["content"], "| has summary:", "The user is testing" in cx[0]["content"])
cx2 = httpx.post(B + "/api/context", headers=A, json={"chat_id": c1, "memory": False}).json()["messages"]
print("memory off works:", "Prefers short answers" not in cx2[0]["content"], "| summary kept:", "The user is testing" in cx2[0]["content"])
print("context for another user's chat:", httpx.post(B + "/api/context", headers=N, json={"chat_id": c1}).status_code)
print("summary of another user's chat:", httpx.get(B + "/api/chats/%s/summary" % c1, headers=N).status_code)
c2 = httpx.post(B + "/api/chat/save", headers=A, json={"role": "user", "content": "Item one about the homelab backups. " * 80}).json()["chat_id"]
for i in range(5):
    httpx.post(B + "/api/chat/save", headers=A, json={"chat_id": c2, "role": "assistant" if i % 2 == 0 else "user", "content": ("Message %d about disks, memory and replication. " % i) * 60})
time.sleep(1)
res = httpx.post(B + "/api/chats/%s/summarize" % c2, headers=A, timeout=600).json()["result"]
print("summarize now:", res)
sm = {"summary": "", "upto": 0}
for _ in range(40):
    sm = httpx.get(B + "/api/chats/%s/summary" % c2, headers=A).json()
    if sm["summary"]:
        break
    time.sleep(3)
print("summary length:", len(sm["summary"]), "| covers older messages:", sm["upto"] > 0)
d2 = sqlite3.connect("/var/lib/localai-chat/chat.db")
for tbl in ("memories", "msgs", "chats"):
    d2.execute("DELETE FROM %s WHERE user IN ('selftest','selftest-user')" % tbl)
d2.commit()
print("memory test rows removed")

print("== cloud isolation")
print("trusted hosts:", httpx.get(B + "/api/config", headers=A).json().get("trusted_hosts"))
httpx.post(B + "/api/memories", headers=A, json={"text": "Cloud test memory."})
c3 = httpx.post(B + "/api/chat/save", headers=A, json={"role": "user", "content": "first message"}).json()["chat_id"]
httpx.post(B + "/api/chat/save", headers=A, json={"chat_id": c3, "role": "assistant", "content": "first reply"})
httpx.post(B + "/api/chat/save", headers=A, json={"chat_id": c3, "role": "user", "content": "second message"})
httpx.put(B + "/api/chats/%s/summary" % c3, headers=A, json={"summary": "Cloud test summary."})
d3 = sqlite3.connect("/var/lib/localai-chat/chat.db")
first = d3.execute("SELECT MIN(id) FROM msgs WHERE chat=?", (c3,)).fetchone()[0]
d3.execute("UPDATE chats SET summary_upto=? WHERE id=?", (first, c3))
d3.commit()
loc = httpx.post(B + "/api/context", headers=A, json={"chat_id": c3}).json()["messages"]
cld = httpx.post(B + "/api/context", headers=A, json={"chat_id": c3, "cloud": True}).json()["messages"]
print("local context roles:", [m["role"] for m in loc], "| memory:", "Cloud test memory" in loc[0]["content"], "| summary:", "Cloud test summary" in loc[0]["content"])
print("cloud context roles:", [m["role"] for m in cld], "| memory:", "Cloud test memory" in cld[0]["content"], "| summary:", "Cloud test summary" in cld[0]["content"])
for tbl in ("memories", "msgs", "chats"):
    d3.execute("DELETE FROM %s WHERE user IN ('selftest','selftest-user')" % tbl)
d3.commit()
print("cloud test rows removed")
