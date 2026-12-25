import os
import hmac
from typing import Optional
from fastapi import FastAPI, Header, HTTPException, Depends
from pydantic import BaseModel
import httpx
from mcrcon import MCRcon
from dotenv import load_dotenv

load_dotenv()

app = FastAPI(title="Homelab API Bridge")

BRIDGE_SECRET = os.getenv("BRIDGE_SECRET", "")
PVE_HOST = os.getenv("PVE_HOST", "https://192.0.2.3:8006").rstrip("/")
PVE_TOKEN_ID = os.getenv("PVE_TOKEN_ID", "")
PVE_TOKEN_SECRET = os.getenv("PVE_TOKEN_SECRET", "")
PVE_VERIFY_SSL = os.getenv("PVE_VERIFY_SSL", "false").lower() == "true"

MC_RCON_HOST = os.getenv("MC_RCON_HOST", "")
MC_RCON_PORT = int(os.getenv("MC_RCON_PORT", "25575"))
MC_RCON_PASSWORD = os.getenv("MC_RCON_PASSWORD", "")


def verify_token(x_bridge_token: Optional[str] = Header(None)):
    if not BRIDGE_SECRET or not x_bridge_token:
        raise HTTPException(status_code=401, detail="Missing bridge token")
    if not hmac.compare_digest(x_bridge_token, BRIDGE_SECRET):
        raise HTTPException(status_code=403, detail="Invalid bridge token")


def pve_headers():
    return {"Authorization": f"PVEAPIToken={PVE_TOKEN_ID}={PVE_TOKEN_SECRET}"}


async def pve_get(path: str):
    async with httpx.AsyncClient(verify=PVE_VERIFY_SSL, timeout=10.0) as client:
        r = await client.get(f"{PVE_HOST}/api2/json{path}", headers=pve_headers())
        r.raise_for_status()
        return r.json().get("data", {})


async def pve_post(path: str):
    async with httpx.AsyncClient(verify=PVE_VERIFY_SSL, timeout=15.0) as client:
        r = await client.post(f"{PVE_HOST}/api2/json{path}", headers=pve_headers())
        r.raise_for_status()
        return r.json().get("data", {})


# ── Read-only endpoint for /dashboard ─────────────────────────────────────────
@app.get("/api/status", dependencies=[Depends(verify_token)])
async def get_status():
    nodes = await pve_get("/nodes")
    guests = await pve_get("/cluster/resources?type=vm")
    return {
        "nodes": [
            {
                "node": n.get("node"),
                "status": n.get("status"),
                "cpu": round(n.get("cpu", 0) * 100, 1),
                "mem_used": n.get("mem", 0),
                "mem_max": n.get("maxmem", 1),
                "uptime": n.get("uptime", 0),
            }
            for n in nodes
        ],
        "guests": [
            {
                "vmid": g.get("vmid"),
                "name": g.get("name"),
                "type": g.get("type"),
                "node": g.get("node"),
                "status": g.get("status"),
                "cpu": round(g.get("cpu", 0) * 100, 1),
                "mem_used": g.get("mem", 0),
                "mem_max": g.get("maxmem", 1),
            }
            for g in sorted(guests, key=lambda x: x.get("vmid", 0))
        ],
    }


# ── Admin Proxmox controls ────────────────────────────────────────────────────
class GuestAction(BaseModel):
    node: str
    guest_type: str  # "lxc" or "qemu"
    vmid: int
    action: str      # "start", "stop", "shutdown", "reboot"


@app.post("/api/admin/proxmox/action", dependencies=[Depends(verify_token)])
async def proxmox_action(body: GuestAction):
    if body.guest_type not in ("lxc", "qemu"):
        raise HTTPException(status_code=400, detail="Invalid guest_type")
    if body.action not in ("start", "stop", "shutdown", "reboot"):
        raise HTTPException(status_code=400, detail="Invalid action")
    data = await pve_post(f"/nodes/{body.node}/{body.guest_type}/{body.vmid}/status/{body.action}")
    return {"ok": True, "upid": data}


# ── Admin Minecraft (CT112) RCON controls ─────────────────────────────────────
class MCCommand(BaseModel):
    command: str


@app.post("/api/admin/minecraft/command", dependencies=[Depends(verify_token)])
async def minecraft_command(body: MCCommand):
    cmd = body.command.strip().lstrip("/")
    if not cmd:
        raise HTTPException(status_code=400, detail="Empty command")
    if not MC_RCON_HOST or not MC_RCON_PASSWORD:
        raise HTTPException(status_code=500, detail="Minecraft RCON not configured")
    try:
        with MCRcon(MC_RCON_HOST, MC_RCON_PASSWORD, port=MC_RCON_PORT, timeout=5) as mcr:
            resp = mcr.command(cmd)
        return {"ok": True, "command": cmd, "response": resp}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"RCON error: {e}")


@app.get("/api/admin/minecraft/list", dependencies=[Depends(verify_token)])
async def minecraft_list():
    try:
        with MCRcon(MC_RCON_HOST, MC_RCON_PASSWORD, port=MC_RCON_PORT, timeout=5) as mcr:
            resp = mcr.command("list")
        return {"ok": True, "raw": resp}
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"RCON error: {e}")