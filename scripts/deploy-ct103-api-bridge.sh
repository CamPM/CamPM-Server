#!/bin/bash
# Deploy ct103-api-bridge to CT103 (/opt/oli-api-bridge). Finds the node holding CT103, asks first.
set -euo pipefail

source "$(dirname "$0")/find-ct.sh"
find_ct 103
echo "CT103 node: $N ($IP)"

D=~/Homelab/ct103-api-bridge
tar -czf /tmp/ct103-api-bridge.tar.gz -C "$D" main.py requirements.txt .env.example
scp /tmp/ct103-api-bridge.tar.gz root@$IP:/tmp/ct103-api-bridge.tar.gz
rm -f /tmp/ct103-api-bridge.tar.gz

read -r -p "Push ct103-api-bridge to CT103:/opt/oli-api-bridge and install deps? (y/N) " a
if [ "$a" != y ]; then
  ssh root@$IP 'rm -f /tmp/ct103-api-bridge.tar.gz'
  exit 0
fi

ssh root@$IP 'bash -s' <<'REMOTE'
set -euo pipefail
pct push 103 /tmp/ct103-api-bridge.tar.gz /tmp/ct103-api-bridge.tar.gz --perms 0644
rm -f /tmp/ct103-api-bridge.tar.gz

pct exec 103 -- bash -c '
  set -euo pipefail
  mkdir -p /opt/oli-api-bridge
  tar -xzf /tmp/ct103-api-bridge.tar.gz -C /opt/oli-api-bridge
  rm -f /tmp/ct103-api-bridge.tar.gz

  cd /opt/oli-api-bridge
  if [ ! -f .env ]; then
    cp .env.example .env
    echo "Created /opt/oli-api-bridge/.env from .env.example — fill in your secrets before starting."
  else
    echo "Keeping existing /opt/oli-api-bridge/.env"
  fi

  if [ ! -d .venv ]; then
    python3 -m venv .venv
  fi
  .venv/bin/pip install -q --upgrade pip
  .venv/bin/pip install -q -r requirements.txt

  ls -la /opt/oli-api-bridge
'
REMOTE

echo "== Done. Run inside CT103 to configure & test:"
echo "   pct exec 103 -- nano /opt/oli-api-bridge/.env"
echo "   pct exec 103 -- /opt/oli-api-bridge/.venv/bin/uvicorn main:app --app-dir /opt/oli-api-bridge --host 0.0.0.0 --port 8787"