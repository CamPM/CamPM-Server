#!/bin/bash
# Deploy ct107-unmanic compose file to CT107.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 107
echo "CT107 is on $N ($IP)"
scp ~/Homelab/ct107-unmanic/compose.yml root@$IP:/tmp/ct107-compose.yml
ssh root@$IP 'pct push 107 /tmp/ct107-compose.yml /opt/unmanic/compose.yml && pct exec 107 -- bash -c "cd /opt/unmanic && docker compose up -d"'
