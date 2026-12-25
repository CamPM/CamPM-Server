#!/bin/bash
# Deploy ct105-requests compose file to CT105. Never copies .env.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 105
echo "CT105 is on $N ($IP)"
scp ~/Homelab/ct105-requests/compose.yml root@$IP:/tmp/ct105-compose.yml
ssh root@$IP 'pct push 105 /tmp/ct105-compose.yml /opt/stack/compose.yml && pct exec 105 -- bash -c "cd /opt/stack && docker compose up -d"'
