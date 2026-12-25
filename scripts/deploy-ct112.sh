#!/bin/bash
# Deploy ct112-minecraft to CT112. Usage: deploy-ct112.sh          (full: configs, access lists, unit, firewall, plugins, restart)
#                                        deploy-ct112.sh plugins  (only compiled .jar files + restart)
set -euo pipefail
MODE=${1:-full}
source "$(dirname "$0")/find-ct.sh"
find_ct 112
echo "CT112 is on $N ($IP), mode $MODE"

STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/jars" "$STAGE/config"

for f in server.properties whitelist.json ops.json banned-players.json banned-ips.json bukkit.yml spigot.yml geyser-config.yml minecraft.service; do
  [ -f "$HOME/Homelab/ct112-minecraft/$f" ] && cp "$HOME/Homelab/ct112-minecraft/$f" "$STAGE/$f"
done
for f in paper-global.yml paper-world-defaults.yml; do
  [ -f "$HOME/Homelab/ct112-minecraft/config/$f" ] && cp "$HOME/Homelab/ct112-minecraft/config/$f" "$STAGE/config/$f"
done
[ -f "$HOME/Homelab/host/$N/guests/112.fw" ] && cp "$HOME/Homelab/host/$N/guests/112.fw" "$STAGE/112.fw"

# Collect all compiled plugin JARs in ct112-minecraft/plugins/
cp "$HOME/Homelab/ct112-minecraft/plugins"/*.jar "$STAGE/jars/" 2>/dev/null || true

COPYFILE_DISABLE=1 tar -C "$STAGE" -cf /tmp/ct112-minecraft.tar .
scp /tmp/ct112-minecraft.tar root@"$IP":/tmp/ct112-minecraft.tar
rm -f /tmp/ct112-minecraft.tar

ssh root@"$IP" "MODE=$MODE bash -s" <<'REMOTE'
set -euo pipefail
export SYSTEMD_PAGER=cat
hostname
rm -rf /tmp/ct112-minecraft; mkdir -p /tmp/ct112-minecraft
tar -xf /tmp/ct112-minecraft.tar -C /tmp/ct112-minecraft

# Push plugin JARs (always)
if ls /tmp/ct112-minecraft/jars/*.jar >/dev/null 2>&1; then
  for jar in /tmp/ct112-minecraft/jars/*.jar; do
    base=$(basename "$jar")
    echo "Pushing plugin: $base"
    pct push 112 "$jar" "/opt/minecraft/server/plugins/$base" --perms 0644
    pct exec 112 -- chown minecraft:minecraft "/opt/minecraft/server/plugins/$base"
  done
fi

if [ "$MODE" = full ]; then
  # Preserve existing non-empty rcon.password on CT112 before pushing server.properties
  if [ -f /tmp/ct112-minecraft/server.properties ]; then
    OLD_RCON=$(pct exec 112 -- sh -c 'grep -m1 "^rcon\.password=" /opt/minecraft/server/server.properties 2>/dev/null || true')
    if [ -n "${OLD_RCON#rcon.password=REPLACE_ME
      OLD_RCON="$OLD_RCON" awk 'BEGIN{r=ENVIRON["OLD_RCON"]} /^rcon\.password=/{print r; next} {print}' \
        /tmp/ct112-minecraft/server.properties > /tmp/ct112-minecraft/server.properties.new
      mv /tmp/ct112-minecraft/server.properties.new /tmp/ct112-minecraft/server.properties
      echo "Preserved existing rcon.password on CT112"
    fi
  fi

  # Core server & access files
  for f in server.properties whitelist.json ops.json banned-players.json banned-ips.json bukkit.yml spigot.yml; do
    [ -f "/tmp/ct112-minecraft/$f" ] && {
      pct push 112 "/tmp/ct112-minecraft/$f" "/opt/minecraft/server/$f" --perms 0644
      pct exec 112 -- chown minecraft:minecraft "/opt/minecraft/server/$f"
    }
  done

  # Paper config/ directory
  pct exec 112 -- mkdir -p /opt/minecraft/server/config
  for f in paper-global.yml paper-world-defaults.yml; do
    [ -f "/tmp/ct112-minecraft/config/$f" ] && {
      pct push 112 "/tmp/ct112-minecraft/config/$f" "/opt/minecraft/server/config/$f" --perms 0644
      pct exec 112 -- chown minecraft:minecraft "/opt/minecraft/server/config/$f"
    }
  done

  [ -f /tmp/ct112-minecraft/geyser-config.yml ] && {
    pct push 112 /tmp/ct112-minecraft/geyser-config.yml /opt/minecraft/server/plugins/Geyser-Spigot/config.yml --perms 0644
    pct exec 112 -- chown minecraft:minecraft /opt/minecraft/server/plugins/Geyser-Spigot/config.yml
  }
  [ -f /tmp/ct112-minecraft/minecraft.service ] && {
    pct push 112 /tmp/ct112-minecraft/minecraft.service /etc/systemd/system/minecraft.service --perms 0644
  }
  [ -f /tmp/ct112-minecraft/112.fw ] && {
    cat /tmp/ct112-minecraft/112.fw > /etc/pve/firewall/112.fw
    pve-firewall restart
  }
fi

rm -rf /tmp/ct112-minecraft /tmp/ct112-minecraft.tar

pct exec 112 -- bash -c '
  systemctl daemon-reload
  systemctl restart minecraft
  sleep 15
  systemctl is-active minecraft
  ss -tulnp | grep -E "25565|19132"
  journalctl -u minecraft -n 12 --no-pager | cut -c1-200
'
REMOTE
