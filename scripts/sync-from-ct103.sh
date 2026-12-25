#!/usr/bin/env bash
set -euo pipefail

HOST="root@192.0.2.50"
CT="103"
CONT="5aaab4ad21a2"
REMOTE_DIR="/workspace/Homelab"
LOCAL_DIR="$HOME/Homelab"

RSYNC_PATH="pct exec $CT -- docker exec -i $CONT rsync"
OPTS=(-rltO --no-owner --no-group --no-perms --exclude='node_modules/' --exclude='.romfs_stock_backup/' --exclude='.DS_Store')

echo "=== Dry-run preview (CT103 -> Pi) ==="
rsync "${OPTS[@]}" -n -i --rsync-path="$RSYNC_PATH" "$HOST:$REMOTE_DIR/" "$LOCAL_DIR/" | grep -E '^[<>][fL]|^cL' | head -n 25 || echo "  (none)"

echo ""
echo "Choose sync direction:"
echo "  1) Two-way (newest file wins)"
echo "  2) CT103 -> Pi"
echo "  3) Pi -> CT103"
echo "  4) Quit"
read -r -p "Select [1-4]: " c

case "$c" in
  1)
    rsync "${OPTS[@]}" -u --rsync-path="$RSYNC_PATH" "$HOST:$REMOTE_DIR/" "$LOCAL_DIR/"
    rsync "${OPTS[@]}" -u --rsync-path="$RSYNC_PATH" "$LOCAL_DIR/" "$HOST:$REMOTE_DIR/"
    echo "Done: 2-way sync (newest wins)."
    ;;
  2)
    rsync "${OPTS[@]}" --rsync-path="$RSYNC_PATH" "$HOST:$REMOTE_DIR/" "$LOCAL_DIR/"
    echo "Done: CT103 -> Pi."
    ;;
  3)
    rsync "${OPTS[@]}" --rsync-path="$RSYNC_PATH" "$LOCAL_DIR/" "$HOST:$REMOTE_DIR/"
    echo "Done: Pi -> CT103."
    ;;
  *)
    echo "Canceled."
    ;;
esac
