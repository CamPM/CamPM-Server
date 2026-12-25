#!/bin/bash
# Deploy ct102-romm compose file to CT102. Never copies .env.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 102
echo "CT102 is on $N ($IP)"
scp ~/Homelab/ct102-romm/compose.yml root@$IP:/tmp/ct102-romm-compose.yml
ssh root@$IP 'pct push 102 /tmp/ct102-romm-compose.yml /opt/romm/compose.yml && pct exec 102 -- bash -c "cd /opt/romm && docker compose up -d"'
