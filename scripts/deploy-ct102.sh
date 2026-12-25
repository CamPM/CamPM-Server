#!/bin/bash
# Deploy ct102-light-media compose file to CT102. Never copies .env.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 102
echo "CT102 is on $N ($IP)"
scp ~/Homelab/ct102-light-media/compose.yml root@$IP:/tmp/ct102-compose.yml
ssh root@$IP 'pct push 102 /tmp/ct102-compose.yml /opt/light-media/compose.yml && pct exec 102 -- bash -c "cd /opt/light-media && docker compose up -d"'
