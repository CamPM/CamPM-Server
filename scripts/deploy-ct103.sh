#!/bin/bash
# Deploy ct103-localai compose file. Finds the node that holds CT103 (HA). Shows a diff, asks first.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 103
echo "CT103 is on $N ($IP)"
scp ~/Homelab/ct103-localai/compose.yml root@$IP:/tmp/ct103-compose.yml
scp ~/Homelab/ct103-localai/init/10-node.sh root@$IP:/tmp/10-node.sh
ssh root@$IP "pct exec 103 -- mkdir -p /opt/code/init && pct push 103 /tmp/10-node.sh /opt/code/init/10-node.sh && pct exec 103 -- chmod 755 /opt/code/init/10-node.sh"
ssh root@$IP 'pct push 103 /tmp/ct103-compose.yml /opt/code/compose.new && pct exec 103 -- bash -c "cd /opt/code && diff compose.yml compose.new && echo SAME"' || true
read -r -p "Replace live compose and run up -d? (y/N) " a
[ "$a" = y ] || exit 0
ssh root@$IP 'pct exec 103 -- bash -c "cd /opt/code && cp compose.yml compose.yml.bak-gitops && mv compose.new compose.yml && docker compose up -d && docker compose ps --format \"table {{.Name}}\t{{.Status}}\""'
