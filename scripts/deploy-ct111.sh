#!/bin/bash
# Deploy ct111-portal (WordPress) compose and configs. Finds the node holding CT111, shows a diff, asks first.
set -euo pipefail
N=""
for h in 192.0.2.3 192.0.2.50 192.0.2.70; do
  N=$(ssh -o ConnectTimeout=5 root@$h "ha-manager status" 2>/dev/null | sed -n 's/.*ct:111 (\([a-z]*\),.*/\1/p') && [ -n "$N" ] && break
done
case ${N:-node-a} in node-a) IP=192.0.2.3;; node-b) IP=192.0.2.50;; node-c) IP=192.0.2.70;; esac
echo "CT111 node: ${N:-node-a (default)} ($IP)"

D=~/Homelab/ct111-portal
scp "$D/compose.yml" root@$IP:/tmp/ct111-compose.yml
[ -f "$D/config/.htaccess" ] && scp "$D/config/.htaccess" root@$IP:/tmp/ct111-htaccess
[ -f "$D/mu-plugins/authentik-tiers.php" ] && scp "$D/mu-plugins/authentik-tiers.php" root@$IP:/tmp/authentik-tiers.php

ssh root@$IP 'bash -s' <<'REMOTE'
set -euo pipefail
pct exec 111 -- mkdir -p /opt/wordpress /opt/wordpress/html/wp-content/mu-plugins
pct push 111 /tmp/ct111-compose.yml /opt/wordpress/compose.new --perms 0644
rm -f /tmp/ct111-compose.yml
pct exec 111 -- bash -c 'cd /opt/wordpress && [ -f compose.yml ] && diff -u compose.yml compose.new && echo "compose.yml: SAME" || true'

if [ -f /tmp/ct111-htaccess ]; then
  pct push 111 /tmp/ct111-htaccess /opt/wordpress/htaccess.new --perms 0644
  rm -f /tmp/ct111-htaccess
  pct exec 111 -- bash -c 'cd /opt/wordpress && [ -f html/.htaccess ] && diff -u html/.htaccess htaccess.new && echo ".htaccess: SAME" || true'
fi

if [ -f /tmp/authentik-tiers.php ]; then
  pct push 111 /tmp/authentik-tiers.php /opt/wordpress/authentik-tiers.new --perms 0644
  rm -f /tmp/authentik-tiers.php
  pct exec 111 -- bash -c 'cd /opt/wordpress && [ -f html/wp-content/mu-plugins/authentik-tiers.php ] && diff -u html/wp-content/mu-plugins/authentik-tiers.php authentik-tiers.new && echo "authentik-tiers.php: SAME" || true'
fi
REMOTE

read -r -p "Apply changes to CT111 and run docker compose up -d? (y/N) " a
if [ "$a" != y ]; then
  ssh root@$IP 'pct exec 111 -- rm -f /opt/wordpress/compose.new /opt/wordpress/htaccess.new /opt/wordpress/authentik-tiers.new'
  exit 0
fi

ssh root@$IP 'bash -s' <<'REMOTE'
set -euo pipefail
pct exec 111 -- bash -c '
  cd /opt/wordpress
  [ -f compose.yml ] && cp compose.yml compose.yml.bak-gitops || true
  mv compose.new compose.yml
  if [ -f htaccess.new ]; then
    [ -f html/.htaccess ] && cp html/.htaccess html/.htaccess.bak-gitops || true
    mv htaccess.new html/.htaccess
    chown 33:33 html/.htaccess
  fi
  if [ -f authentik-tiers.new ]; then
    [ -f html/wp-content/mu-plugins/authentik-tiers.php ] && cp html/wp-content/mu-plugins/authentik-tiers.php html/wp-content/mu-plugins/authentik-tiers.php.bak-gitops || true
    mv authentik-tiers.new html/wp-content/mu-plugins/authentik-tiers.php
    chown -R 33:33 html/wp-content/mu-plugins
  fi
  docker compose up -d
  docker compose ps --format "table {{.Name}}\t{{.Status}}"
'
REMOTE