#!/bin/bash
# Build a PaperMC plugin from ~/Homelab/_repos/minecraft-plugins/<name> on CT112
# using Gradle 9.2.1 + JDK 25, then pull the compiled .jar back into ct112-minecraft/plugins/.
# Usage: build-mc-plugin.sh <plugin-name> [--deploy]
set -euo pipefail

NAME=${1:-}
FLAG=${2:-}
[ -n "$NAME" ] || { echo "usage: build-mc-plugin.sh <plugin-name> [--deploy]"; exit 1; }

SRC="$HOME/Homelab/_repos/minecraft-plugins/$NAME"
OUT="$HOME/Homelab/ct112-minecraft/plugins"
[ -d "$SRC" ] || { echo "Source directory not found: $SRC"; exit 1; }
mkdir -p "$OUT"

N=""
for h in 192.0.2.50 192.0.2.3; do
  N=$(ssh -o ConnectTimeout=5 root@"$h" "ha-manager status" 2>/dev/null | sed -n 's/.*ct:112 (\([a-z]*\),.*/\1/p') && [ -n "$N" ] && break
done
case $N in
  Homelab) IP=192.0.2.3;;
  node-b) IP=192.0.2.50;;
  *) echo "CT112 node not found (is it in HA?)"; exit 1;;
esac
echo "Building '$NAME' on CT112 ($N / $IP)..."

COPYFILE_DISABLE=1 tar -C "$SRC" --exclude='build' --exclude='.gradle' -cf "/tmp/${NAME}-src.tar" .
scp "/tmp/${NAME}-src.tar" root@"$IP":"/tmp/${NAME}-src.tar"
rm -f "/tmp/${NAME}-src.tar"

JAR_NAME=$(ssh root@"$IP" "NAME='$NAME' FLAG='$FLAG' bash -s" <<'REMOTE'
set -euo pipefail
BUILD_DIR="/tmp/plugin-build-${NAME}"
pct exec 112 -- rm -rf "$BUILD_DIR"
pct exec 112 -- mkdir -p "$BUILD_DIR"
pct push 112 "/tmp/${NAME}-src.tar" "/tmp/${NAME}-src.tar"
rm -f "/tmp/${NAME}-src.tar"
pct exec 112 -- tar -xf "/tmp/${NAME}-src.tar" -C "$BUILD_DIR"
pct exec 112 -- rm -f "/tmp/${NAME}-src.tar"

pct exec 112 -- bash -c "cd '$BUILD_DIR' && /opt/gradle/bin/gradle build --no-daemon" >&2

JAR_PATH=$(pct exec 112 -- find "$BUILD_DIR/build/libs" -maxdepth 1 -name '*.jar' ! -name '*-sources.jar' ! -name '*-javadoc.jar' | head -n1)
[ -n "$JAR_PATH" ] || { echo "No built JAR found in $BUILD_DIR/build/libs" >&2; exit 1; }
JAR_BASE=$(basename "$JAR_PATH")

pct pull 112 "$JAR_PATH" "/tmp/${JAR_BASE}"

if [ "$FLAG" = "--deploy" ]; then
  pct exec 112 -- cp "$JAR_PATH" "/opt/minecraft/server/plugins/${JAR_BASE}"
  pct exec 112 -- chown minecraft:minecraft "/opt/minecraft/server/plugins/${JAR_BASE}"
  pct exec 112 -- systemctl restart minecraft >&2
fi

pct exec 112 -- rm -rf "$BUILD_DIR"
echo "$JAR_BASE"
REMOTE
)

scp root@"$IP":"/tmp/${JAR_NAME}" "$OUT/${JAR_NAME}"
ssh root@"$IP" "rm -f '/tmp/${JAR_NAME}'"

echo "== Built and pulled: $OUT/${JAR_NAME}"
[ "$FLAG" = "--deploy" ] && echo "== Deployed to CT112 and restarted minecraft."
