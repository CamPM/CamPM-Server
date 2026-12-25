#!/bin/bash
# Deploy ct104-vaultwarden compose file to CT104. Touches only the compose file.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 104
echo "CT104 is on $N ($IP)"
scp ~/Homelab/ct104-vaultwarden/compose.yml root@$IP:/tmp/ct104-compose.yml
ssh root@$IP 'pct push 104 /tmp/ct104-compose.yml /mnt/vault_data/docker-compose.yml && pct exec 104 -- bash -c "cd /mnt/vault_data && docker compose up -d"'
