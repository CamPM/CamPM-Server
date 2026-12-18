#!/usr/bin/env bash
set -euo pipefail



# ==============================================================================

# Configuration

# ==============================================================================

NODES=("192.0.2.3" "192.0.2.50" "192.0.2.70")

SSH_OPTS="-o BatchMode=yes -o ConnectTimeout=4 -o StrictHostKeyChecking=accept-new"



SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

REPO_ROOT="$(dirname "$SCRIPT_DIR")"

BACKUP_DIR="${REPO_ROOT}/cluster-state"

TIMESTAMP=$(date +"%Y-%m-%d %H:%M:%S")

INVENTORY_FILE="${BACKUP_DIR}/cluster_inventory.md"



TAR_EXCLUDES=(

"--exclude=*.mkv" "--exclude=*.mp4" "--exclude=*.avi" "--exclude=*.mov"

"--exclude=*.mp3" "--exclude=*.flac" "--exclude=*.wav" "--exclude=*.m4a"

"--exclude=*.iso" "--exclude=*.img" "--exclude=*.qcow2" "--exclude=*.vmdk"

"--exclude=*.jar" "--exclude=*.mca" "--exclude=*.mcr" "--exclude=*.pak"

"--exclude=*.bin" "--exclude=*.rom" "--exclude=*.wad"

"--exclude=*.tar*" "--exclude=*.zip" "--exclude=*.7z" "--exclude=*.rar"

"--exclude=*.db" "--exclude=*.sqlite*" "--exclude=*.sql"

"--exclude=*.log" "--exclude=*.cache" "--exclude=__pycache__"

"--exclude=node_modules" "--exclude=.git" "--exclude=transcode"

"--exclude=media" "--exclude=downloads" "--exclude=torrents"

"--exclude=world" "--exclude=world_nether" "--exclude=world_the_end"

"--exclude=plugins/*.jar" "--exclude=mods/*.jar"

)



mkdir -p "$BACKUP_DIR"



cat <<EOF > "$INVENTORY_FILE"

# Proxmox Cluster Inventory & Service Report

*Last Synced: ${TIMESTAMP}*



EOF



echo "=== Starting Cluster Config Sync (${TIMESTAMP}) ==="



for NODE_IP in "${NODES[@]}"; do

echo "----------------------------------------------------------------"

echo "[*] Probing Proxmox Node: ${NODE_IP}..."



if ! ssh $SSH_OPTS "root@${NODE_IP}" "true" 2>/dev/null; then

echo " [!] Node ${NODE_IP} is OFFLINE or unreachable. Skipping (preserving existing repo data)."

echo "## Node: ${NODE_IP} (OFFLINE)" >> "$INVENTORY_FILE"

echo -e "*Node unreachable during sync at ${TIMESTAMP}. Previous backups preserved.*\n" >> "$INVENTORY_FILE"

continue

fi



NODE_NAME=$(ssh $SSH_OPTS "root@${NODE_IP}" "hostname")

echo " [+] Connected to ${NODE_NAME} (${NODE_IP})"



NODE_DIR="${BACKUP_DIR}/${NODE_NAME}_${NODE_IP}"

rm -rf "${NODE_DIR}/host-configs"

mkdir -p "${NODE_DIR}/host-configs/etc"



echo "## Node: ${NODE_NAME} (\`${NODE_IP}\`)" >> "$INVENTORY_FILE"



# 1. Sync Proxmox Host Configs via tar over SSH (no rsync needed)

echo " [*] Syncing Proxmox host configurations..."

ssh $SSH_OPTS "root@${NODE_IP}" "tar -cf - --ignore-failed-read -C /etc interfaces hosts fstab vzdump.cron 2>/dev/null || true" \
| tar -xf - -C "${NODE_DIR}/host-configs/etc/" 2>/dev/null || true

ssh $SSH_OPTS "root@${NODE_IP}" "tar -cf - --ignore-failed-read -C /etc/pve storage.cfg datacenter.cfg lxc qemu-server 2>/dev/null || true" \
| tar -xf - -C "${NODE_DIR}/host-configs/" 2>/dev/null || true



# 2. Inventory VMs (qm list)

echo "### Virtual Machines (QEMU)" >> "$INVENTORY_FILE"

VM_LIST=$(ssh $SSH_OPTS "root@${NODE_IP}" "qm list | tail -n +2" || true)

if [[ -n "$VM_LIST" ]]; then

echo "| VMID | Name | Status | Memory (MB) |" >> "$INVENTORY_FILE"

echo "| :--- | :--- | :--- | :--- |" >> "$INVENTORY_FILE"

while read -r vmid name status mem bootdisk pid; do

echo "| ${vmid} | ${name} | ${status} | ${mem} |" >> "$INVENTORY_FILE"

done <<< "$VM_LIST"

echo "" >> "$INVENTORY_FILE"

else

echo -e "*No VMs found.*\n" >> "$INVENTORY_FILE"

fi



# 3. Inventory and Inspect LXC Containers (pct list)

echo "### LXC Containers" >> "$INVENTORY_FILE"

PCT_LIST=$(ssh $SSH_OPTS "root@${NODE_IP}" "pct list | tail -n +2" || true)



if [[ -n "$PCT_LIST" ]]; then

while read -r CTID STATUS LOCK_OR_NAME MAYBE_NAME; do

if [[ -n "$MAYBE_NAME" ]]; then

CT_NAME="$MAYBE_NAME"

else

CT_NAME="$LOCK_OR_NAME"

fi



echo " [>] Processing CT ${CTID} (${CT_NAME}) [${STATUS}]..."

CT_DIR="${NODE_DIR}/ct-${CTID}-${CT_NAME}"



echo "#### CT ${CTID}: \`${CT_NAME}\` (${STATUS})" >> "$INVENTORY_FILE"



if [[ "$STATUS" != "running" ]]; then

echo -e "*Container is stopped; internal inspection skipped.*\n" >> "$INVENTORY_FILE"

continue

fi



# 4. Inspect Running Services & Docker inside the LXC via pct exec

INSPECT_OUTPUT=$(ssh $SSH_OPTS "root@${NODE_IP}" "pct exec ${CTID} -- bash -c '

echo \"---SYSTEMD---\"

if command -v systemctl >/dev/null 2>&1; then

systemctl list-units --type=service --state=running --no-pager --no-legend | awk \"{print \\\$1}\" | grep -vE \"^(systemd-|dbus|getty|ssh|cron|rsyslog|networking|user@)\" || true

fi

echo \"---DOCKER---\"

if command -v docker >/dev/null 2>&1; then

docker ps --format \"{{.Names}} ({{.Image}}) - {{.Status}}\" 2>/dev/null || true

fi

echo \"---COMPOSE_PATHS---\"

if command -v docker >/dev/null 2>&1; then

docker ps -q 2>/dev/null | xargs -r docker inspect --format \"{{index .Config.Labels \\\"com.docker.compose.project.working_dir\\\"}}\" 2>/dev/null | sort -u || true

fi

'" 2>/dev/null || true)



SYSTEMD_SVCS=$(echo "$INSPECT_OUTPUT" | sed -n '/---SYSTEMD---/,/---DOCKER---/p' | grep -v "^---" || true)

DOCKER_CTRS=$(echo "$INSPECT_OUTPUT" | sed -n '/---DOCKER---/,/---COMPOSE_PATHS---/p' | grep -v "^---" || true)

COMPOSE_PATHS=$(echo "$INSPECT_OUTPUT" | sed -n '/---COMPOSE_PATHS---/,$p' | grep -v "^---" | grep -v "^$" || true)



if [[ -n "$DOCKER_CTRS" ]]; then

echo "**Docker Containers:**" >> "$INVENTORY_FILE"

while IFS= read -r line; do

[[ -n "$line" ]] && echo "- \`${line}\`" >> "$INVENTORY_FILE"

done <<< "$DOCKER_CTRS"

fi



if [[ -n "$SYSTEMD_SVCS" ]]; then

echo "**Custom Systemd Services:**" >> "$INVENTORY_FILE"

while IFS= read -r line; do

[[ -n "$line" ]] && echo "- \`${line}\`" >> "$INVENTORY_FILE"

done <<< "$SYSTEMD_SVCS"

fi



if [[ -z "$DOCKER_CTRS" && -z "$SYSTEMD_SVCS" ]]; then

echo "*No custom systemd services or Docker containers detected.*" >> "$INVENTORY_FILE"

fi

echo "" >> "$INVENTORY_FILE"



# 5. Pull Configs directly via tar (no rsync required)

REMOTE_PATHS="/opt /srv /etc/systemd/system /root /home ${COMPOSE_PATHS}"



EXTRA_ETC=$(ssh $SSH_OPTS "root@${NODE_IP}" "pct exec ${CTID} -- bash -c '

for d in /etc/pihole /etc/dnsmasq.d /etc/nginx /etc/caddy /etc/wireguard /etc/cloudflared /etc/samba /etc/nfs*; do

[ -e \"\$d\" ] && echo \"\$d\"

done

'" 2>/dev/null || true)



ALL_TARGETS="${REMOTE_PATHS} ${EXTRA_ETC}"



echo " Pulling configs from: $(echo $ALL_TARGETS | tr '\n' ' ')"



rm -rf "$CT_DIR"

mkdir -p "$CT_DIR"



ssh $SSH_OPTS "root@${NODE_IP}" "pct exec ${CTID} -- tar -cf - \
--ignore-failed-read \
${TAR_EXCLUDES[*]} \
${ALL_TARGETS} 2>/dev/null || true" \
| tar -xf - -C "$CT_DIR" 2>/dev/null || true



done <<< "$PCT_LIST"

else

echo -e "*No containers found.*\n" >> "$INVENTORY_FILE"

fi

done



echo "----------------------------------------------------------------"

echo "=== Sync Complete ==="

echo "Inventory report saved to: ${INVENTORY_FILE}"

echo "Configs synced to: ${BACKUP_DIR}"

