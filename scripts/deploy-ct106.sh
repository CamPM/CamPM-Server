#!/bin/bash
# Deploy ct106-downloads compose file to CT106. Never copies gluetun.env.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 106
echo "CT106 is on $N ($IP)"
scp ~/Homelab/ct106-downloads/compose.yml root@$IP:/tmp/ct106-compose.yml
ssh root@$IP 'pct push 106 /tmp/ct106-compose.yml /opt/stack/compose.yml && pct exec 106 -- bash -c "cd /opt/stack && docker compose up -d"'
