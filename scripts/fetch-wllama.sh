#!/bin/bash
# Fetch wllama 4.0.0 engine files into ct103-chat/static/vendor (not in git).
set -e
V=4.0.0
DEST=~/Homelab/ct103-chat/static/vendor
T=$(mktemp -d)
cd "$T"
npm pack "@wllama/wllama@$V" "@wllama/wllama-compat@$V" >/dev/null 2>&1
mkdir main compat
tar xzf wllama-wllama-$V.tgz -C main
tar xzf wllama-wllama-compat-$V.tgz -C compat
mkdir -p "$DEST"
cp main/package/esm/index.min.js "$DEST/wllama.min.js"
cp main/package/esm/wasm/wllama.wasm "$DEST/wllama.wasm"
cp compat/package/wasm/wllama.wasm "$DEST/wllama-compat.wasm"
cp main/package/LICENCE "$DEST/LICENSE-wllama.txt"
echo "$V" > "$DEST/VERSION"
ls -l "$DEST"
shasum -a 256 "$DEST"/*.wasm "$DEST"/*.js
rm -rf "$T"
