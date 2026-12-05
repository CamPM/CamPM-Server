import hmac
import os
import subprocess
import time
import requests
import urllib3
import uvicorn
from mcp.server.fastmcp import FastMCP
from starlette.responses import PlainTextResponse

urllib3.disable_warnings()
HOSTS = ["192.0.2.50", "192.0.2.3", "192.0.2.70"]
USER = "mcp-agent@pve"
TOKEN_NAME = "mcp-read"
MAXCHARS = 2000


def _read(p):
    with open(p) as f:
        return f.read().strip()


PVE_TOKEN = _read("/etc/localai/pve_read_token")
MCP_TOKEN = _read("/etc/localai/mcp_token")
AUTH = {"Authorization": "PVEAPIToken=%s!%s=%s" % (USER, TOKEN_NAME, PVE_TOKEN)}


def api(path):
    err = None
    for h in HOSTS:
        try:
            r = requests.get("https://%s:8006/api2/json%s" % (h, path), headers=AUTH, verify=False, timeout=8)
            r.raise_for_status()
            return r.json()["data"]
        except Exception as e:
            err = e
    raise RuntimeError("Proxmox API unreachable: %s" % err)


def gb(x):
    return "%.1fG" % ((x or 0) / 2**30)


def t_status():
    d = api("/cluster/status")
    out = []
    for x in d:
        if x["type"] == "cluster":
            out.append("cluster %s quorate=%s" % (x["name"], x.get("quorate")))
        elif x["type"] == "node":
            out.append("node %s %s ip=%s" % (x["name"], "online" if x.get("online") else "OFFLINE", x.get("ip", "?")))
    return out


def t_resources():
    return ["node %s %s cpu=%d%% mem=%s/%s up=%dh" % (
        x["node"], x.get("status"), 100 * x.get("cpu", 0), gb(x.get("mem")), gb(x.get("maxmem")),
        x.get("uptime", 0) // 3600) for x in api("/cluster/resources?type=node")]


def t_guests():
    rows = sorted(api("/cluster/resources?type=vm"), key=lambda x: x["vmid"])
    return ["%s %s %s %s %s mem=%s/%s" % (
        x["vmid"], x.get("name"), x["type"], x["node"], x.get("status"), gb(x.get("mem")), gb(x.get("maxmem")))
        for x in rows]


def t_storage():
    return ["%s on %s %s %s/%s" % (
        x["storage"], x["node"], x.get("status"), gb(x.get("disk")), gb(x.get("maxdisk")))
        for x in api("/cluster/resources?type=storage")]


def t_backups():
    return ["job %s enabled=%s schedule=%s storage=%s guests=%s" % (
        x.get("id"), x.get("enabled"), x.get("schedule"), x.get("storage"), x.get("vmid", "all"))
        for x in api("/cluster/backup")]


def t_tasks():
    rows = sorted(api("/cluster/tasks"), key=lambda x: x.get("starttime", 0), reverse=True)[:10]
    return ["%s %s %s %s %s" % (
        time.strftime("%m-%d %H:%M", time.localtime(x.get("starttime", 0))),
        x.get("node"), x.get("type"), x.get("id", ""), x.get("status", "running")) for x in rows]


TOPICS = {"status": t_status, "resources": t_resources, "guests": t_guests,
          "storage": t_storage, "backups": t_backups, "tasks": t_tasks}


def trim(lines):
    text = "\n".join(lines)
    return text if len(text) <= MAXCHARS else text[:MAXCHARS] + "\n[trimmed]"


mcp = FastMCP("cluster", host="0.0.0.0", port=8001)


REPO = "/opt/code/workspace/Homelab"
SKIP = {".git", "_public", "_repos", "node_modules", "vendor", "venv", "__pycache__"}
RCAP = 3000


def _p(rel):
    full = os.path.realpath(os.path.join(REPO, str(rel or "").lstrip("/")))
    if full != REPO and not full.startswith(REPO + os.sep):
        raise ValueError("path is outside the repo")
    return full


def _cap(t):
    return t if len(t) <= RCAP else t[:RCAP] + "\n[cut at %d characters]" % RCAP


@mcp.tool()
def repo_list(path: str = "") -> str:
    """List files and folders in the git repo. path is relative to the repo root, empty for the root."""
    try:
        d = _p(path)
        names = sorted(os.listdir(d))
        out = [n + ("/" if os.path.isdir(os.path.join(d, n)) else "") for n in names if n != ".git"]
        more = "" if len(out) <= 120 else "\n[%d more not shown]" % (len(out) - 120)
        return _cap("\n".join(out[:120]) + more)
    except Exception as e:
        return "error: %s" % e


@mcp.tool()
def repo_read(path: str, start_line: int = 1) -> str:
    """Read a text file from the git repo with line numbers. Use start_line to continue a long file."""
    try:
        f = _p(path)
        if os.path.isdir(f):
            return "that is a folder, use repo_list"
        with open(f, "rb") as fh:
            raw = fh.read(400000)
        if b"\x00" in raw[:4000]:
            return "binary file, not shown"
        lines = raw.decode("utf-8", "replace").split("\n")
        start = max(1, int(start_line))
        out, used = [], 0
        for i in range(start - 1, len(lines)):
            row = "%d: %s" % (i + 1, lines[i][:300])
            if used + len(row) > RCAP:
                out.append("[stopped at line %d, call again with start_line=%d]" % (i, i + 1))
                break
            out.append(row)
            used += len(row) + 1
        return "\n".join(out) or "(empty or past the end)"
    except Exception as e:
        return "error: %s" % e


@mcp.tool()
def repo_search(query: str, path: str = "") -> str:
    """Case-insensitive text search in the git repo. Returns file:line: text for up to 30 matches."""
    try:
        q = str(query).lower()
        if not q:
            return "empty query"
        hits, seen = [], 0
        for root, dirs, files in os.walk(_p(path)):
            dirs[:] = [d for d in dirs if d not in SKIP]
            for fn in files:
                seen += 1
                if seen > 4000 or len(hits) >= 30:
                    break
                fp = os.path.join(root, fn)
                try:
                    if os.path.getsize(fp) > 300000:
                        continue
                    with open(fp, "rb") as fh:
                        raw = fh.read()
                except Exception:
                    continue
                if b"\x00" in raw[:4000]:
                    continue
                for n, line in enumerate(raw.decode("utf-8", "replace").split("\n"), 1):
                    if q in line.lower():
                        hits.append("%s:%d: %s" % (os.path.relpath(fp, REPO), n, line.strip()[:160]))
                        if len(hits) >= 30:
                            break
        return _cap("\n".join(hits) or "no matches")
    except Exception as e:
        return "error: %s" % e


@mcp.tool()
def repo_log(count: int = 10, path: str = "") -> str:
    """Recent git commits (one line each), optionally only for one path."""
    try:
        cmd = ["git", "-C", REPO, "log", "-n", str(max(1, min(int(count), 30))), "--oneline"]
        if path:
            cmd += ["--", os.path.relpath(_p(path), REPO)]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        return _cap((r.stdout or r.stderr).strip() or "no commits")
    except Exception as e:
        return "error: %s" % e


@mcp.tool()
def cluster_query(topic: str) -> str:
    """Read-only cluster info. topic is one of: status, resources, guests, storage, backups, tasks."""
    f = TOPICS.get(topic)
    if not f:
        return "unknown topic. use one of: " + ", ".join(TOPICS)
    try:
        return trim(f())
    except Exception as e:
        return "error: %s" % e


@mcp.tool()
def get_guest(vmid: int) -> str:
    """Read-only status of one VM or container by VMID."""
    try:
        g = [x for x in api("/cluster/resources?type=vm") if x["vmid"] == vmid]
        if not g:
            return "no guest with vmid %s" % vmid
        g = g[0]
        s = api("/nodes/%s/%s/%s/status/current" % (g["node"], g["type"], vmid))
        return trim(["%s %s (%s) on %s: %s" % (vmid, s.get("name"), g["type"], g["node"], s.get("status")),
                     "cpus=%s cpu=%d%% mem=%s/%s up=%dh ha=%s" % (
                         s.get("cpus"), 100 * s.get("cpu", 0), gb(s.get("mem")), gb(s.get("maxmem")),
                         s.get("uptime", 0) // 3600, s.get("ha", {}).get("state", "none"))])
    except Exception as e:
        return "error: %s" % e


class Auth:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            got = dict(scope["headers"]).get(b"authorization", b"").decode()
            if not hmac.compare_digest(got, "Bearer " + MCP_TOKEN):
                await PlainTextResponse("unauthorized", status_code=401)(scope, receive, send)
                return
        await self.app(scope, receive, send)


if __name__ == "__main__":
    uvicorn.run(Auth(mcp.streamable_http_app()), host="0.0.0.0", port=8001, log_level="warning")
