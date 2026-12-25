#!/bin/bash
# Deploy ct110-auth compose file to CT110. Never copies .env.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 110
echo "CT110 is on $N ($IP)"
scp ~/Homelab/ct110-auth/compose.yml root@$IP:/tmp/ct110-compose.yml
ssh root@$IP 'pct push 110 /tmp/ct110-compose.yml /root/authentik/compose.yml && pct exec 110 -- bash -c "cd /root/authentik && docker compose up -d"'
