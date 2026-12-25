# Rebuild guide

This repo describes a 2-node Proxmox cluster (plus an RPi 1B quorum device) running Docker stacks in LXC containers.
Names, IPs and domain here are examples. Replace them with yours.

## 0. Replace before you start
- Domain: example.com # reviewed
- Nodes: node-a, node-b (192.0.2.x examples). The third node (node-c) is retired.
- IDs marked REPLACE_ME or 00000000-... in the blueprint, HA and VM files # reviewed

## 1. Proxmox cluster
1. Install Proxmox VE on 2 nodes and join them into one cluster. Add an RPi 1B as a qdevice for quorum. Quorum needs 2 of 3 votes (two nodes + qdevice), so only one of the three can be down at a time.
2. Storage: see host/cluster/storage.cfg (ZFS pools, NFS media, backup storage).
3. Network: host/<node>/interfaces.
4. HA: host/cluster/ha-resources.cfg, ha-rules.cfg, datacenter.cfg.
5. Backups and replication: host/cluster/jobs.cfg, replication-jobs.txt.
6. Per node: copy host/<node>/safe-reboot.*, reboot.target.d/timeout.conf, sanoid.conf, syncoid files.
   Enable with: systemctl daemon-reload && systemctl enable --now safe-reboot.service
7. Cloudflare tunnel: host/shared/cloudflared.service. Put your own token in /etc/cloudflared/token (mode 600).

## 2. Guests
Create each CT or VM from host/<node>/guests/<id>.conf (cores, memory, disk, mounts).
Unprivileged LXC with nesting and keyctl for Docker. Install Docker and the compose plugin in each.

| Guest | Folder | Notes |
|---|---|---|
| CT100 Pi-hole | host/pihole | native install plus Unbound |
| VM101 Home Assistant | vm101-homeassistant | HAOS VM |
| CT102 Jellyfin, ROMM | ct102-light-media, ct102-romm | |
| CT104 Vaultwarden | ct104-vaultwarden | |
| CT105 requests | ct105-requests | Arr apps, Seerr, Aurral |
| CT106 downloads | ct106-downloads | VPN + qBittorrent |
| CT107 Unmanic | ct107-unmanic | needs NVIDIA runtime |
| CT108 Actual | ct108-finance | |
| CT109 OpenCloud | ct109-files | upstream compose + custom files |
| CT110 Authentik | ct110-auth | |
| CT111 WordPress | ct111-portal | WordPress Portal |

## 3. Order
1. Pi-hole (DNS).
2. Authentik (CT110). Import ct110-auth/blueprint-export.yaml as a blueprint. Create your users, add them to groups, create new OAuth secrets.
3. Other stacks. For each: copy .env.example to the real env file name, fill it in, mode 600, then docker compose up -d.
4. Wire SSO: Jellyfin (ct102-light-media/SETUP.md), ROMM, Aurral, OpenCloud, Home Assistant.
5. Seerr, Arr apps and Aurral: connect them to each other in their web UIs.

## 4. Secrets you must create
Authentik secret key and DB password, SMTP login, OAuth client secrets, LDAP bind password, VPN WireGuard key, ROMM DB passwords and auth key, Actual and AI keys, Lidarr key, Cloudflare tunnel token, Pi-hole web password, Home Assistant secrets.yaml.
Never commit these. Keep a break-glass local admin in Jellyfin, Home Assistant, ROMM and Aurral.

## 5. Not included
Databases, media, user accounts, plugin configs with secrets, backups.

## 6. Deploy
scripts/deploy-ct*.sh copy a stack's compose file to its container and run docker compose up -d. Edit the IPs inside first.

## 7. Code editor & Repository Workspace (CT103)
- code-server runs in CT103 with its own login off (`ct103-localai/compose.yml`).
- Login comes from Authentik: create a Proxy provider, bind your admin group, and add it to the embedded outpost.
- CT103 clones the repo locally on ZFS at `/workspace/Homelab`. It holds passwordless SSH keys to cluster nodes and git credentials, allowing scripts (`ship.sh`, `deploy-*.sh`) to run directly from CT103.
