#!/bin/bash
# Deploy ct102-moonlight to CT102. Creates /opt/moonlight first.
# The container runs as uid 999, so /opt/moonlight/server must be owned by 999.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 102
echo "CT102 is on $N ($IP)"
scp ~/Homelab/ct102-moonlight/compose.yml root@$IP:/tmp/ct102-moonlight-compose.yml
scp ~/Homelab/ct102-moonlight/config.json root@$IP:/tmp/ct102-moonlight-config.json
ssh root@$IP 'pct exec 102 -- mkdir -p /opt/moonlight/server && pct push 102 /tmp/ct102-moonlight-compose.yml /opt/moonlight/compose.yml && pct push 102 /tmp/ct102-moonlight-config.json /opt/moonlight/server/config.json && pct exec 102 -- bash -c "chown -R 999:999 /opt/moonlight/server && cd /opt/moonlight && docker compose up -d"'
