# Shared helper: find which Proxmox node currently hosts a CT.
# Usage: source "$(dirname "$0")/find-ct.sh" && find_ct <ctid>
# Sets N (node name) and IP (node IP). Exits 1 if not found.
find_ct() {
  local id="$1"
  N=""
  IP=""
  local host conf
  for host in 192.0.2.50 192.0.2.3; do
    conf=$(ssh -o ConnectTimeout=5 "root@$host" "ls /etc/pve/nodes/*/lxc/${id}.conf 2>/dev/null" 2>/dev/null | head -n1 || true)
    if [ -n "$conf" ]; then
      N=$(printf '%s\n' "$conf" | sed -n 's|.*/nodes/\([^/]*\)/lxc/.*|\1|p')
      break
    fi
  done
  case "$N" in
    Homelab) IP=192.0.2.3 ;;
    node-b) IP=192.0.2.50 ;;
    *) echo "CT${id} node not found" >&2; exit 1 ;;
  esac
}
