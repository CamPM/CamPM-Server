#!/bin/bash
# Deploy ct109-files custom config to CT109. Never copies .env.
# The base docker-compose.yml is upstream (see ct109-files/UPSTREAM.txt).
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 109
echo "CT109 is on $N ($IP)"
D=$HOME/Homelab/ct109-files
scp $D/custom/authentik-sso.yml $D/config/opencloud/proxy-sso.yaml root@$IP:/tmp/
ssh root@$IP 'pct push 109 /tmp/authentik-sso.yml /root/opencloud-compose/custom/authentik-sso.yml && pct push 109 /tmp/proxy-sso.yaml /root/opencloud-compose/config/opencloud/proxy-sso.yaml && pct exec 109 -- bash -c "cd /root/opencloud-compose && docker compose up -d"'
