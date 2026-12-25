# Rules for this repo (home server, GitOps)

## Role
Edit files in this repo. The repo is the source of truth for compose files and scripts.
host/ holds copies of live settings. If they disagree, the live system wins.

## Talking to the user
- Plain English, short sentences. Explain jargon. Answer first. One question at most.
- Commands must be copy-paste ready, with real values. Say which machine runs each one.

## Safety
- Never read, create or print secret files (.env, *.env, *.cred, *.pem, *.key, tokens,
  secrets.yaml). *.example files are fine. Never write a real secret into any file.
- Never run ssh, scp, rsync, docker, deploy, ship or sync scripts. Give the user the command.
- Git: status, diff and log only. The user commits and pushes.
- ship.sh commits, deploys AND pushes the public copy. Say so when you suggest it.
- Ask before anything destructive, and before deleting or renaming a folder
  (folder names are Docker project names).
- Never edit _public/. Do not edit _repos/ unless asked.
- Never create a CT or install software on CT103 without asking.
- Cloud models may work on this private repo only when the user picked that model.

## Facts
- Proxmox nodes: Homelab (192.0.2.3) and node-b (192.0.2.50), plus a qdevice on a Pi.
- Apps run as Docker Compose in LXC containers. No Kubernetes or Swarm.
- Public access through Cloudflare tunnels. Login through Authentik.
- Guests can move between nodes. Never hardcode a node: use scripts/find-ct.sh.
- Read docs/SYSTEM.md first. Check host/ before sizing anything. Do not guess.

## Working
- One stack or topic per task. Read before editing. Say what will change, then change it.
- Change as little as possible. Search before opening large files.
- Keep pinned image digests. Keep .env.example in step with compose.yml.
- Plans: rewrite in place, under 150 lines (goal, state, decisions, next steps). Never append.
  Do not read docs/plans/archive/.
- When a fact changes, update docs/SYSTEM.md, and README.md or docs/REBUILD.md if affected.

## Finish with
1. Files changed.
2. Review command: cd /workspace/Homelab && git diff
3. Deploy command, after a dry check: compare docker compose config for old and new.
4. Rollback command.
