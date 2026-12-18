#!/bin/bash
# Pull CT112 (minecraft-crossplay) live state into ~/Homelab. Read-only on servers.
set -euo pipefail

DEST="$HOME/Homelab/ct112-minecraft"
mkdir -p "$DEST/plugins" "$DEST/config"

N=""
for h in 192.0.2.50 192.0.2.3; do
  N=$(ssh -o ConnectTimeout=5 root@"$h" "ha-manager status" 2>/dev/null | sed -n 's/.*ct:112 (\([a-z]*\),.*/\1/p') && [ -n "$N" ] && break
done
case $N in
  Homelab) IP=192.0.2.3;;
  node-b) IP=192.0.2.50;;
  *) echo "CT112 node not found (is it in HA?)"; exit 1;;
esac
echo "CT112 is on $N ($IP)"

# 1. Host-side LXC config & firewall
mkdir -p "$HOME/Homelab/host/$N/guests"
ssh root@"$IP" "grep -vE '^(#|cipassword)' /etc/pve/lxc/112.conf | sed -E 's/=([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}/=MAC/g'" \
  > "$HOME/Homelab/host/$N/guests/112.conf"
ssh root@"$IP" "cat /etc/pve/firewall/112.fw" \
  > "$HOME/Homelab/host/$N/guests/112.fw"

# 2. Container-side systemd unit & core server/access configs
ssh root@"$IP" "pct exec 112 -- cat /etc/systemd/system/minecraft.service" \
  > "$DEST/minecraft.service"

for f in server.properties whitelist.json ops.json banned-players.json banned-ips.json bukkit.yml spigot.yml; do
  ssh root@"$IP" "pct exec 112 -- test -f '/opt/minecraft/server/$f' && pct exec 112 -- cat '/opt/minecraft/server/$f'" \
    > "$DEST/$f" || rm -f "$DEST/$f"
done

for f in paper-global.yml paper-world-defaults.yml; do
  ssh root@"$IP" "pct exec 112 -- test -f '/opt/minecraft/server/config/$f' && pct exec 112 -- cat '/opt/minecraft/server/config/$f'" \
    > "$DEST/config/$f" || rm -f "$DEST/config/$f"
done

# 3. Geyser config (comments stripped so check-edit passes cleanly)
ssh root@"$IP" "pct exec 112 -- cat /opt/minecraft/server/plugins/Geyser-Spigot/config.yml" \
  | grep -vE '^\s*#|^\s*$' > "$DEST/geyser-config.yml"

# 4. Snapshot of installed plugin JARs
ssh root@"$IP" "pct exec 112 -- bash -c 'ls -1 /opt/minecraft/server/plugins/*.jar 2>/dev/null | xargs -r -n1 basename | sort'" \
  > "$DEST/plugins.list"

echo "== pulled CT112 state into $DEST"
ls -la "$DEST"
echo "== plugins:"
cat "$DEST/plugins.list"
