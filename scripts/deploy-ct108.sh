#!/bin/bash
# Deploy ct108-finance compose file to CT108. Never copies env files.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 108
echo "CT108 is on $N ($IP)"
scp ~/Homelab/ct108-finance/compose.yml root@$IP:/tmp/ct108-compose.yml
ssh root@$IP 'pct exec 108 -- cp -p /opt/actual/compose.yml /opt/actual/compose.yml.bak-gitops && pct push 108 /tmp/ct108-compose.yml /opt/actual/compose.yml && pct exec 108 -- bash -c "cd /opt/actual && docker compose up -d"'
