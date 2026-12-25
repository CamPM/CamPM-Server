#!/bin/bash
# Deploy ct111-portal (WordPress) compose and configs. Shows a diff, asks first.
set -euo pipefail
source "$(dirname "$0")/find-ct.sh"
find_ct 111
echo "CT111 node: $N ($IP)"
D=~/Homelab/ct111-portal
scp "$D/compose.yml" root@$IP:/tmp/ct111-compose.yml
[ -f "$D/config/.htaccess" ] && scp "$D/config/.htaccess" root@$IP:/tmp/ct111-htaccess
[ -f "$D/mu-plugins/authentik-tiers.php" ] && scp "$D/mu-plugins/authentik-tiers.php" root@$IP:/tmp/authentik-tiers.php
[ -f "$D/mu-plugins/oli-api-bridge.php" ] && scp "$D/mu-plugins/oli-api-bridge.php" root@$IP:/tmp/oli-api-bridge.php
[ -d "$D/brand" ] && tar -czf /tmp/ct111-brand.tar.gz -C "$D" brand && scp /tmp/ct111-brand.tar.gz root@$IP:/tmp/ct111-brand.tar.gz && rm -f /tmp/ct111-brand.tar.gz
[ -d "$D/themes" ] && tar -czf /tmp/ct111-themes.tar.gz -C "$D" themes && scp /tmp/ct111-themes.tar.gz root@$IP:/tmp/ct111-themes.tar.gz && rm -f /tmp/ct111-themes.tar.gz
[ -d "$D/pages" ] && tar -czf /tmp/ct111-pages.tar.gz -C "$D" pages && scp /tmp/ct111-pages.tar.gz root@$IP:/tmp/ct111-pages.tar.gz && rm -f /tmp/ct111-pages.tar.gz

read -r -p "Apply changes to CT111 and run docker compose up -d? (y/N) " a
if [ "$a" != y ]; then
  ssh root@$IP 'rm -f /tmp/ct111-compose.yml /tmp/ct111-htaccess /tmp/authentik-tiers.php /tmp/ct111-brand.tar.gz /tmp/ct111-themes.tar.gz /tmp/ct111-pages.tar.gz'
  exit 0
fi

ssh root@$IP 'bash -s' <<'REMOTE'
set -euo pipefail
pct exec 111 -- mkdir -p /opt/wordpress /opt/wordpress/html/wp-content/mu-plugins /opt/wordpress/html/wp-content/themes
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

if [ -f /tmp/oli-api-bridge.php ]; then
  pct push 111 /tmp/oli-api-bridge.php /opt/wordpress/oli-api-bridge.new --perms 0644
  rm -f /tmp/oli-api-bridge.php
  pct exec 111 -- bash -c 'cd /opt/wordpress && [ -f html/wp-content/mu-plugins/oli-api-bridge.php ] && diff -u html/wp-content/mu-plugins/oli-api-bridge.php oli-api-bridge.new && echo "oli-api-bridge.php: SAME" || true'
fi

# Deploy shared brand CSS/assets to mu-plugins/brand
if [ -f /tmp/ct111-brand.tar.gz ]; then
  pct push 111 /tmp/ct111-brand.tar.gz /tmp/ct111-brand.tar.gz --perms 0644
  rm -f /tmp/ct111-brand.tar.gz
  pct exec 111 -- bash -c '
    tar -xzf /tmp/ct111-brand.tar.gz -C /opt/wordpress/html/wp-content/mu-plugins
    chown -R 33:33 /opt/wordpress/html/wp-content/mu-plugins/brand
    rm -f /tmp/ct111-brand.tar.gz
  '
fi

# Deploy Homelab and StudioTheme child themes
if [ -f /tmp/ct111-themes.tar.gz ]; then
  pct push 111 /tmp/ct111-themes.tar.gz /tmp/ct111-themes.tar.gz --perms 0644
  rm -f /tmp/ct111-themes.tar.gz
  pct exec 111 -- bash -c '
    tar -xzf /tmp/ct111-themes.tar.gz --strip-components=1 -C /opt/wordpress/html/wp-content/themes
    chown -R 33:33 /opt/wordpress/html/wp-content/themes/Homelab /opt/wordpress/html/wp-content/themes/StudioTheme
    rm -f /tmp/ct111-themes.tar.gz
  '
fi

# Deploy synced Gutenberg page markup to example.com
if [ -f /tmp/ct111-pages.tar.gz ]; then
  pct push 111 /tmp/ct111-pages.tar.gz /tmp/ct111-pages.tar.gz --perms 0644
  rm -f /tmp/ct111-pages.tar.gz
  pct exec 111 -- bash -c '
    mkdir -p /tmp/ct111-pages
    tar -xzf /tmp/ct111-pages.tar.gz -C /tmp/ct111-pages
    for SLUG in admin dashboard; do
      FILE="/tmp/ct111-pages/pages/home-${SLUG}.html"
      if [ -s "$FILE" ]; then
        POST_ID=$(docker exec wordpress-portal wp post list --allow-root --post_type=page --name="$SLUG" --field=ID --url=https://example.com | head -n1)
        if [ -n "$POST_ID" ]; then
          docker exec -i wordpress-portal wp post update "$POST_ID" --allow-root --url=https://example.com --post_content=- < "$FILE"
        fi
      fi
    done
    rm -rf /tmp/ct111-pages /tmp/ct111-pages.tar.gz
  '
fi
REMOTE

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
  if [ -f oli-api-bridge.new ]; then
  [ -f html/wp-content/mu-plugins/oli-api-bridge.php ] && cp html/wp-content/mu-plugins/oli-api-bridge.php html/wp-content/mu-plugins/oli-api-bridge.php.bak-gitops || true
  mv oli-api-bridge.new html/wp-content/mu-plugins/oli-api-bridge.php
  chown 33:33 html/wp-content/mu-plugins/oli-api-bridge.php
  fi
  docker compose up -d
  docker compose ps --format "table {{.Name}}\t{{.Status}}"
'
REMOTE