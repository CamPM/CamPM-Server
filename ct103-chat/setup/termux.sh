#!/data/data/com.termux/files/usr/bin/bash
# OliBot: set up a local model in Termux. Made by the chat page. Safe to run again.
REPO="__REPO__"
FILE="__FILE__"
PORT=8080
DIR="$HOME/olibot"

say() { printf '\n== %s\n' "$*"; }
die() { printf '\nSTOP: %s\n' "$*"; exit 1; }

mkdir -p "$DIR/models" "$DIR/logs" || die "cannot create $DIR"

say "1. Your phone"
PHONE=$(getprop ro.product.model 2>/dev/null)
ANDROID=$(getprop ro.build.version.release 2>/dev/null)
CORES=$(nproc 2>/dev/null || echo 4)
MEM_TOTAL_KB=$(awk '/^MemTotal/ {print $2}' /proc/meminfo)
MEM_AVAIL_KB=$(awk '/^MemAvailable/ {print $2}' /proc/meminfo)
FREE_KB=$(df -Pk "$HOME" | awk 'NR==2 {print $4}')
echo "Phone: ${PHONE:-unknown}, Android ${ANDROID:-unknown}"
echo "CPU cores: $CORES"
echo "RAM: $((MEM_TOTAL_KB / 1024)) MB total, $((MEM_AVAIL_KB / 1024)) MB free now"
echo "Storage free: $((FREE_KB / 1024)) MB"

say "2. Installing tools (the first run takes a few minutes)"
pkg update -y || die "pkg update failed. Check your internet, then run this again."
pkg install -y curl git cmake clang make || die "could not install the build tools"

say "3. Checking the model file"
URL="https://huggingface.co/$REPO/resolve/main/$FILE"
OUT="$DIR/models/$FILE"
CODE=$(curl -s -o /dev/null -w '%{http_code}' -IL "$URL")
case "$CODE" in
  200) ;;
  401|403) die "this model needs a Hugging Face login (a gated model). Pick another file or repo." ;;
  404) die "could not find $FILE in $REPO. Check the names on Hugging Face." ;;
  *) die "Hugging Face answered HTTP $CODE. Try again in a minute." ;;
esac
SIZE=$(curl -sIL "$URL" | awk 'tolower($1) == "content-length:" {v = $2} END {print v + 0}')
[ "${SIZE:-0}" -gt 1000000 ] || die "could not read the file size from Hugging Face."
echo "Model file: $((SIZE / 1048576)) MB"
[ $((SIZE / 1024)) -lt "$FREE_KB" ] || [ -f "$OUT" ] || die "not enough free storage for this model."
[ $((SIZE / 1024 * 100)) -lt $((MEM_TOTAL_KB * 70)) ] || die "this model is too big for this phone's RAM (it must be under 70 percent of RAM). Pick a smaller file."
[ $((SIZE / 1024)) -lt $((MEM_AVAIL_KB * 85 / 100)) ] || echo "Warning: little free RAM right now. Close other apps for better results."

say "4. Downloading the model (it can resume if it stops)"
CUR=$(stat -c %s "$OUT" 2>/dev/null || echo 0)
if [ "$CUR" -ne "$SIZE" ]; then
  curl -L -C - --fail --progress-bar -o "$OUT" "$URL" || die "download failed. Run this command again to resume."
else
  echo "Already downloaded."
fi

say "5. Getting llama.cpp"
LS=$(command -v llama-server)
if [ -z "$LS" ] && [ -x "$DIR/llama.cpp/build/bin/llama-server" ]; then LS="$DIR/llama.cpp/build/bin/llama-server"; fi
if [ -z "$LS" ]; then
  pkg install -y llama-cpp >/dev/null 2>&1
  LS=$(command -v llama-server)
fi
if [ -z "$LS" ]; then
  echo "Building llama.cpp from source. This takes 10 to 30 minutes. Keep Termux open and the screen on."
  pkg install -y libandroid-spawn >/dev/null 2>&1
  [ -d "$DIR/llama.cpp" ] || git clone --depth 1 https://github.com/ggml-org/llama.cpp "$DIR/llama.cpp" || die "could not download llama.cpp"
  JOBS=$((CORES / 2)); [ "$JOBS" -lt 2 ] && JOBS=2
  ( cd "$DIR/llama.cpp" && cmake -B build -DCMAKE_BUILD_TYPE=Release -DLLAMA_CURL=OFF && cmake --build build --target llama-server -j "$JOBS" ) || die "build failed. Close other apps and run this command again."
  LS="$DIR/llama.cpp/build/bin/llama-server"
fi
[ -x "$LS" ] || die "llama-server was not found"

say "6. Choosing settings for this phone"
SPARE_MB=$(( (MEM_TOTAL_KB - SIZE / 1024) / 1024 ))
if [ "$SPARE_MB" -lt 1500 ]; then CTX=2048
elif [ "$SPARE_MB" -lt 3000 ]; then CTX=4096
elif [ "$SPARE_MB" -lt 6000 ]; then CTX=8192
else CTX=16384; fi
THREADS=$((CORES / 2)); [ "$THREADS" -lt 2 ] && THREADS=2
echo "Context window: $CTX tokens. Threads: $THREADS."
echo "These are a first guess. They are saved in $DIR/start.sh, so you can edit them."
printf '#!/data/data/com.termux/files/usr/bin/bash\ntermux-wake-lock 2>/dev/null\npkill -f "llama-server.*--port %s" 2>/dev/null\nsleep 1\nnohup "%s" -m "%s" --host 127.0.0.1 --port %s -c %s -t %s --jinja > "%s/logs/server.log" 2>&1 &\n' "$PORT" "$LS" "$OUT" "$PORT" "$CTX" "$THREADS" "$DIR" > "$DIR/start.sh"
chmod +x "$DIR/start.sh"

say "7. Starting the model server"
bash "$DIR/start.sh"
printf 'Loading the model'
for i in $(seq 1 90); do
  if curl -sf "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    printf '\n\nREADY. The model is running on this phone at http://127.0.0.1:%s/v1\n' "$PORT"
    printf 'Go back to the chat page and press the Use this phone button.\n'
    printf 'If Termux restarts later, run: bash ~/olibot/start.sh\n'
    printf 'If Android stops Termux in the background, set its battery use to unrestricted.\n'
    exit 0
  fi
  printf '.'; sleep 2
done
printf '\n'
tail -n 15 "$DIR/logs/server.log"
die "the model did not start within 3 minutes. The last log lines are above."
