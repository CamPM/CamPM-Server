# System facts (read this first)
Updated Dec 24 2026. No secrets here. Hardware: host/*/inventory.txt. Guest settings: host/*/guests/.

## Cluster
- Proxmox VE 9.2, 2 nodes plus a qdevice. Quorum needs 2 of 3 votes, so only one of the three can be down.
- HA policy: migrate on shutdown. Gateway .1. DNS: Pi-hole CT100 (Unbound behind it). Time zone America/Chicago.
- Nodes: Homelab (.3, tank + ssd-zfs pools, NFS media server), node-b (.50, GTX 1660 Ti, backup pool). node-c retired Dec 2026; its 512 GB SSD is in Homelab as ZFS pool ssd (storage ssd-zfs).
- Others: Mac M2 Mini (.169) runs LM Studio and holds the repos. Pi 1B (DietPi) is a wake-on-LAN relay.
- Firewall: cluster firewall on, default ACCEPT. CT103 has its own rules: only the Authentik host may reach port 8080.

## Guests
- CT100 Pi-hole (native, no Docker). VM101 Home Assistant OS.
- CT102 Jellyfin and ROMM. CT104 Vaultwarden. CT105 Arr apps, Seerr, Aurral, LYD.
- CT106 VPN and qBittorrent (pinned to Homelab). CT107 Unmanic (pinned to node-b).
- CT108 Actual. CT109 OpenCloud (pinned to Homelab). CT110 Authentik. CT111 WordPress Portal.
- CT103 code-server, localai-chat, MCP, GPU model. Pinned to node-b (GTX 1660 Ti passthrough). ZFS local clone workspace.
- All stacks use docker compose. Folder names are project names. Never rename them.

## Login design
- Authentik (CT110) is the identity provider. Embedded outpost serves the code editor proxy login.
- Jellyfin: LDAP outpost for passwords, SSO plugin for OIDC. ROMM, Aurral, OpenCloud, Home Assistant: OIDC.
- Break-glass local admin accounts exist in Jellyfin, Home Assistant, ROMM and Aurral. OpenCloud has none (rollback files on CT109). Vaultwarden is independent of Authentik.
- Public hostnames go through Cloudflare tunnels. The editor hostname points at Authentik, not at CT103.

## Backups and replication
- vzdump 02:00 daily to NFS (backup-nfs) for 100-105 and 108-113 (VM101 plus 11 CTs: 100,101,102,103,104,105,108,109,110,111,112,113). Weekly job for CT106, CT107 and VM200.
- Replication: see docs/STORAGE.md.
- sanoid snapshots on Homelab. syncoid pulls tank/protected to node-b nightly (syncoid-protected.timer daily 03:30).
- CT106 and CT109 are removed from HA (no HA service for them).

## Editor workflow
- Edit in code-server (CT103) in the repo clone on local ZFS (`/workspace/Homelab`). Cline runs in edit-only mode with local GPU model or chat backend.
- CT103 holds passwordless SSH keys to Proxmox nodes (`.3`, `.50`) and git credentials, so `ship.sh` and `deploy-*.sh` run directly from CT103.
- Public copy is built in _public (ignored by Git) with names, IPs and IDs masked.
- Keyboard patch: the live page has only a test marker. keyboard-fix.js is not applied yet.

## Pinned images
Jellyfin, ROMM, Seerr, Aurral, Vaultwarden, code-server are pinned by digest. Others use latest tags.

## Open items
- Real keyboard patch and a build script for the patched page.
- Ollama plan and CT103 resize (plan from Cline, resize lines reviewed first).
- Move the weekly backup off 03:30. Optional: second Pi-hole, Bazzite VM, Immich.
- Lidarr has old failed items. Pi-hole finance DNS cleanup. Authentik is slow (about 1 s per request).
- CT111 WordPress portal (served at the apex domain). 1 core, 1 GB, 8 GB on ha-zfs. Image pinned.

## VM 200 bazzite (gaming desktop, GPU passthrough)
- Node: Homelab only. RTX 2060 (09:00.x) is passed through, so the VM cannot move. NOT in HA, no replication, onboot 1. Game disk (scsi1) is excluded from backups (backup=0).
- OS: Bazzite nvidia-open (ostree). q35, OVMF, TPM v2, 8 cores, 8GB, balloon 0.
- Pool: VM 200 disks on ssd-zfs (NVMe SSD in Homelab).
- Secure Boot: OFF in the VM firmware (Bazzite kernel gave "bad shim signature" with it on).
- Display: live config has vga std. A virtual display plus the NVIDIA card has crashed KDE before; if it recurs, set qm set 200 --vga none.
- Suspend disabled with args: -global ICH9-LPC.disable_s3=1 -global ICH9-LPC.disable_s4=1 (guest suspended itself and looked frozen).
- Net: net0 firewall=0. With firewall=1 the VM got no DHCP reply (169.254 address). IP is static 192.0.2.72 (set in Bazzite with nmcli, connection enp6s18).
- Disks: scsi0 128G OS (tank-zfs), scsi1 200G games (tank-zfs, ext4 label games, mounted at /var/mnt/games via fstab nofail).
- Pool warning: tank is near 80% with both disks reserved. Do not add more large disks to tank.
- USB passthrough: Corsair Harpoon mouse 1b1c:1b65, TIETI keyboard 062a:38df.
- Proxmox RAM graph shows about 100% because passthrough locks all guest memory. Real use is about 2GB.
- Open: Sunshine / Steam Remote Play, DHCP reservation for the VM, delete the ISO in /var/lib/vz/template/iso (7.5G) after final check.

### VM 200 update (Nov 25 2026)
- Bazzite self-updated from Fedora 42 to Fedora 45 image (bazzite-nvidia-open:stable). The login manager changed from SDDM to Plasma Login. Old /etc/sddm.conf.d file does not work anymore.
- Autologin: /etc/plasmalogin.conf.d/autologin.conf with [Autologin] User=bazzite Session=plasma. Confirmed after reboot.
- Sunshine: no longer in the image. Installed as a USER Flatpak (dev.lizardbyte.app.Sunshine, user flathub remote). Service: app-dev.lizardbyte.app.Sunshine (enabled, user). Config in ~/.config/sunshine carried over, pairing kept. ujust setup-sunshine fails over SSH (system install needs admin prompt).
- VM firewall (firewalld zone home, ens18): rich rules for 192.0.2.0/24: tcp 47984-47990, tcp 48010, udp 47998-48010. Remote play via Tailscale subnet route on node-b (traffic appears as 192.0.2.50). Not yet tested away from home.
- SSH: sshd enabled, password login only (keys deferred on purpose).
- Moonlight client: Android phone, connects to 192.0.2.72.
- Open: gamepad udev rule (60-sunshine.rules was never written, /dev/uhid is root-only), router DHCP reservation for MAC BC:24:11:C4:E1:58, delete the 7.5G ISO, remote play test.

## CT102 moonlight-web (browser access to VM 200)
- Stack: /opt/moonlight on CT102 (node-b), repo folder ct102-moonlight/. Image mrcreativ3001/moonlight-web-stream v3.0.2, pinned by digest. Deploy with scripts/deploy-ct102-moonlight.sh (NOT deploy-ct102.sh).
- Web: 192.0.2.75:8085. UDP 40000-40010 for WebRTC (nat_1to1 192.0.2.75). Runs as uid 999, so /opt/moonlight/server is chown 999 by the deploy script. config.json is the full generated file plus our changes (forwarded header, secure cookie, pair name home-web).
- Login: Cloudflare tunnel, Authentik proxy provider "Remote Desktop" (embedded outpost, CT110), app bound to home admins only, public name vm.example.com. The app trusts header X-authentik-username.
- Firewall: /etc/pve/firewall/102.fw. Port 8085 accepts only CT110 (192.0.2.67), drops everyone else. policy_in stays ACCEPT so Jellyfin and ROMM are unchanged. Do not remove it: without it anyone on the LAN could fake the username header.
- Pairing: moonlight-web host 192.0.2.72 paired with Sunshine by PIN. Sunshine needs csrf_allowed_origins = https://192.0.2.72:47990 in ~/.var/app/dev.lizardbyte.app.Sunshine/config/sunshine/sunshine.conf (Flatpak config path). Add any other Sunshine web-UI address there too.
- Remote video: UDP direct over the Tailscale subnet route on node-b. Through the tunnel alone it falls back to WebSocket (TCP, more lag).
- Open: Homarr iframe test, ship.sh matches ct102 prefix and runs deploy-ct102.sh for this folder, router reservation for the VM, delete the 7.5G ISO.

### VM 200 update (Nov 27 2026)
- Bluetooth: motherboard Intel AC 9260 (USB 8087:0025) passed through as usb2. Works in Bazzite (bluetoothctl).
- Sunshine start-up (Flatpak, KDE Plasma portal): after every boot KDE asked "Allow Sunshine to gain remote control privileges?" on the physical screen, and Sunshine opened no ports until someone clicked. The saved restore token did not help (KDE logged "No entry for remote-desktop").
- Fix: pre-authorization entry in the KDE permission table, run once in Bazzite: flatpak permission-set kde-authorized remote-desktop dev.lizardbyte.app.Sunshine yes. Undo: flatpak permission-remove kde-authorized remote-desktop. Tested: one unattended reboot, Sunshine ready in about 238 s.
- If the dialog ever returns: qm sendkey 200 ret on Homelab answers it (Enter is the default button). Screenshot: spectacle -b -n -f -o /tmp/screen.png over SSH.
- Sunshine is a user Flatpak, so its config is under ~/.var/app/dev.lizardbyte.app.Sunshine/config/sunshine (sunshine.conf, portal_token, credentials).

## CT102 Jellyfin note (Nov 26 2026)
- Plugin ReplayGain 12.0.1.1 is DISABLED (status Disabled in plugins/ReplayGain_12.0.1.1/meta.json, backup meta.json.bak). It added a loudnorm filter to copy-only streams, and ffmpeg refuses filter plus copy (exit 234), so MP3s failed. Stored loudness data is untouched. Re-enable only after a plugin update fixes it.
- Compose has an extra 1900/udp port from a DLNA test. DLNA does not work from a Docker bridge network. Harmless.
- Storage map: docs/STORAGE.md

## VM 200 update (Dec 1 2026)

### Sunshine watchdog
- Sunshine once stopped answering on TLS port 47984 (timeouts, many CLOSE-WAIT sockets). All clients showed "offline". A Sunshine restart fixed it. No re-pair was needed. The cause is unknown.
- A user timer on VM 200 now checks it every 2 minutes: sunshine-health.timer. Script: ~/.local/bin/sunshine-health.sh.
- Rule: if port 47989 says SERVER_FREE and 3 checks in a row time out (curl rc 28) on 47984, the script restarts Sunshine.
- Healthy result is rc 56 (instant refusal of the plain request).
- Logs: journalctl --user -t sunshine-health
- Undo: systemctl --user disable --now sunshine-health.timer

### No Man's Sky hang fix
- The hang came from the Steam step "Processing Vulkan Shaders". It stalled on the single HDD behind the games disk. It was not RAM, VRAM or GPU.
- Fix: Steam > Settings > Downloads > turn OFF "Allow background processing of Vulkan shaders". It survives reboots. Leave it off.
- If it returns later: move the games disk to NVMe-backed storage (ha-pool).

### Remote play over Tailscale
- node-b is the Tailscale subnet router for 192.0.2.0/24. Phone and Quest 3 use it when away from home.
- They reach Sunshine at 192.0.2.72. Traffic appears to come from 192.0.2.50. The VM firewalld rules already allow the LAN range.
- Video uses WebRTC/UDP directly over the Tailscale route. This is the preferred way to play remotely.
- The Cloudflare tunnel (vm.example.com) works for the browser client, but video falls back to WebSocket and lags. Cloudflare terms for video are unverified.

## Local AI (CT103 localai, Dec 2 to 3 2026)
- Plan: docs/plans/localai.md. Repo folders ct103-mcp and ct103-chat. Deploy scripts scripts/deploy-ct103-mcp.sh and scripts/deploy-ct103-chat.sh (argument ui pushes only static files and config.json, no restart). ship.sh has a case line for each.
- CT103 runs on node-b (192.0.2.65), 6 GB RAM, pinned there by HA rule ha-ct103 (it has the GPU), no replica. See the Dec 5 update below.
- localai-mcp.service: read-only cluster MCP server on port 8001 (user mcp, /opt/localai, venv, mcp pinned below 2). Tools cluster_query and get_guest. Bearer token /etc/localai/mcp_token (root:mcp 640). Proxmox user mcp-agent@pve has role PVEAuditor, token mcp-read, secret in /etc/localai/pve_read_token. A write test returns 403. [Dec 5: also repo_list, repo_read, repo_search and repo_log.]
- localai-chat.service: web chat backend on port 8090 (user chat, /opt/localai-chat, database /var/lib/localai-chat/chat.db). Secrets in /etc/localai-chat (lms_token, mcp_token). Settings in /opt/localai-chat/config.json, read on every request. Rotating the MCP token means re-running the deploy.
- CT103 firewall (/etc/pve/firewall/103.fw): 8001 from the Mac (192.0.2.169), 8090 and 8080 from CT110 (192.0.2.67). Backups on node-b: /root/103.fw.bak-localai and /root/103.fw.bak-chat.
- Web: https://ai.example.com through Authentik app home-ai (embedded outpost) and the Cloudflare tunnel. Group home admins gets the cluster tools. Other users chat without tools. The page also searches Hugging Face through the server, and a device model on a phone runs in Termux. [Dec 5: tool access is now set per user on the Admin page.]
- Mac mini (mac-host): LM Studio server with a token (~/.config/localai/lms_token). Model ternary-bonsai-2-4b-mlx. Measured: 8k context, prompts up to about 6000 tokens, Metal out-of-memory above that. LM Studio loads models with its own defaults. It does not start by itself after a reboot. [Dec 5: the Mac model is now google/gemma-3-4b. See the update below.]
- CT108: actual-mcp runs with MCP_READ_ONLY=true (36 of 84 tools). The old compose file is saved by deploy-ct108.sh as compose.yml.bak-gitops.
- CT107 (Unmanic): CPU encoder, 1 worker. Media mount is a raw lxc.mount.entry because Proxmox will not replicate bind mounts. Replication job 107-0 to Homelab every 2 hours.
- Open: LM Studio autostart, iPad in-browser engine (tab is killed after a model load), cloud usage limits. GPU for CT103 and the in-browser engine on Android are done (see the Dec 5 update below).

## Local AI update (CT103 localai, Dec 5 2026)
- CT103 now has the GTX 1660 Ti on node-b. Device lines are in 103.conf (backup /root/103.conf.bak-gpu on node-b). NVIDIA 595.99.02 user libraries were installed inside CT103 from the host .run file with --no-kernel-modules. CT107 (Unmanic) has no GPU lines and encodes on the CPU. HA rule ha-ct103 pins CT103 to node-b only (rules backup /root/ha-rules.bak-ct103).
- CT103 RAM is 6 GB with 1 GB swap (backup /root/103.conf.bak-ram). At 4 GB the kernel killed llama-server several times (oom-kill), which showed up as 503 Loading model errors.
- GPU model server: llama.cpp b12987 CUDA 12.8 build in /opt/llama. The CUDA runtime libraries sit in their own folder and must be on LD_LIBRARY_PATH (the unit sets it). Service llama-server, user llama, listens on 127.0.0.1:8082 only. Model: Ternary Bonsai 2 9B Q2_0 (2.4 GB) with the Q8_0 vision file, context 16384, one slot, thinking on with --reasoning-budget 1024, sampling set to the model card thinking values. VRAM about 3.9 GB. Tested: 16 tool-selection runs (14 right, the 2 misses read the file first), vision ok, about 43 tokens per second. Previous unit backup /root/llama-server.service.bak-qwen3vl. Older models kept on disk in /opt/models: qwen3vl-4b, qwen3-4b.
- Chat service (ct103-chat): servers list in config.json: olibot-ct (GPU, vision) and olibot-mac (Gemma 3 4B in LM Studio on the Mac mini, token file in /etc/localai-chat). One chat with guest models that answer once per message; Let the team continue never runs by itself. Per-user tool switches, all off by default. File attach (text, and images for vision servers). Presets are saved per user on the server, API keys stay in the browser only.
- Admin page (admins only): events table, usage per user and model, per-user tool access (default off), event log with filters, journals for llama-server, localai-mcp and localai-chat (chat user is in systemd-journal). Page errors are sent to the log.
- Repo tools: repo_list, repo_read, repo_search, repo_log in the MCP service (user mcp, read-only, path confined to the repo). propose_edit is handled by the chat service: it saves a pending edit, an admin reviews the full diff in a pop-up, and Approve writes the file only. No commit, no push, no ship tool for models. Refused paths: .git, _public, _repos, static/vendor, git-ignored files. Chat user is in group repoedit (gid 1000) for those writes. The public push stays a manual y/N in ship.sh.
- In-browser engine: wllama 4.0.0 single thread, files fetched by scripts/fetch-wllama.sh into ct103-chat/static/vendor (not in git). Works on Android Firefox. On iPad the tab was killed within 30 seconds of a model load in Firefox and Safari (cause unproven).
