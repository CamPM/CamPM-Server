#!/usr/bin/env bash
set -uo pipefail

ROOT="${ROOT_DIR:-$HOME/Homelab}"
PI="${PI_HOST:-root@192.0.2.23}"
BARE_ROOT="${PI_BARE_ROOT:-/srv/git/Homelab.git}"
BARE_BASE="${PI_BARE_BASE:-/srv/git/Homelab}"
PI_ROOT="${PI_WORK_ROOT:-/root/Homelab}"
REMOTE="${REMOTE_NAME:-pi}"
STAMP="$(date +%Y%m%d-%H%M)"

SOCK="/tmp/sync-pi-${UID}-$$"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=5 -o LogLevel=ERROR -o ControlMaster=auto -o "ControlPath=$SOCK" -o ControlPersist=60)
export GIT_SSH_COMMAND="ssh ${SSH_OPTS[*]}"
RSYNC_SSH="ssh ${SSH_OPTS[*]}"
RSYNC_OPTS=(-rltO --no-owner --no-group --no-perms --exclude='.git/' --exclude='node_modules/' --exclude='.romfs_stock_backup/' --exclude='.DS_Store')

cleanup() { ssh -O exit "${SSH_OPTS[@]}" "$PI" >/dev/null 2>&1 || true; rm -f "$SOCK"; }
trap cleanup EXIT

q() { printf '%q' "$1"; }
pi_q() { ssh -n "${SSH_OPTS[@]}" "$PI" "$@" 2>/dev/null; }
pi_run() { ssh -n "${SSH_OPTS[@]}" "$PI" "$@"; }
ask() { local r=""; printf "%s" "$1" >&2; read -r r </dev/tty 2>/dev/null || read -r r || r=""; printf "%s" "$r"; }


has_files_local() { [ -d "$1" ] && [ -n "$(find "$1" \( -name node_modules -o -name .romfs_stock_backup -o -name .git \) -prune -o -type f ! -name .DS_Store -print -quit 2>/dev/null)" ]; }
has_files_pi() { [ -n "$(pi_q "test -d $(q "$1") && find $(q "$1") \\( -name node_modules -o -name .romfs_stock_backup -o -name .git \\) -prune -o -type f ! -name .DS_Store -print -quit")" ]; }

paths_for() {
  if [ "$1" = "." ]; then
    LW="$ROOT"; BP="$BARE_ROOT"; PW="$PI_ROOT"
  else
    LW="$ROOT/$1"; BP="$BARE_BASE/$1.git"; PW="$PI_ROOT/$1"
  fi
}

declare -A SEEN=()
REPOS=()
RESULTS=()
add_repo() { local k="${1:-.}"; [ -z "${SEEN[$k]+x}" ] && { SEEN["$k"]=1; REPOS+=("$k"); }; }
log_res() { RESULTS+=("$1: $2"); }

pi_state() {
  local pw="$1" line
  PI_EX=0; PI_DIRTY=0; PI_BR=""; PI_AHEAD=0
  while IFS= read -r line; do
    case "$line" in
      EX=*) PI_EX="${line#EX=}" ;;
      DR=*) PI_DIRTY="${line#DR=}" ;;
      BR=*) PI_BR="${line#BR=}" ;;
      AH=*) PI_AHEAD="${line#AH=}" ;;
    esac
  done < <(pi_q "
    w=$(q "$pw")
    [ -e \"\$w/.git\" ] || { echo EX=0; exit 0; }
    echo EX=1
    b=\$(git -C \"\$w\" symbolic-ref --quiet --short HEAD 2>/dev/null || true)
    echo BR=\$b
    [ -n \"\$(git -C \"\$w\" status --porcelain 2>/dev/null)\" ] && echo DR=1 || echo DR=0
    if [ -n \"\$b\" ]; then
      git -C \"\$w\" fetch -q origin 2>/dev/null || true
      if git -C \"\$w\" rev-parse --verify -q \"refs/remotes/origin/\$b\" >/dev/null 2>&1; then
        echo AH=\$(git -C \"\$w\" rev-list --count \"refs/remotes/origin/\$b..HEAD\" 2>/dev/null || echo 0)
      else
        echo AH=1
      fi
    fi
  ")
  [[ "$PI_EX" =~ ^[0-9]+$ ]] || PI_EX=0
  [[ "$PI_DIRTY" =~ ^[0-9]+$ ]] || PI_DIRTY=0
  [[ "$PI_AHEAD" =~ ^[0-9]+$ ]] || PI_AHEAD=0
}

update_pi_wc() {
  local pw="$1" bp="$2" br="$3" force="$4"
  if [ "$PI_EX" -eq 0 ]; then
    if pi_q "test -d $(q "$pw") && [ -n \"\$(ls -A $(q "$pw") 2>/dev/null)\" ]"; then
      echo "  ! $pw exists on Pi without .git; leaving untouched."
      return 0
    fi
    pi_run "mkdir -p $(q "$(dirname "$pw")") && git clone -q $(q "$bp") $(q "$pw")"
    return $?
  fi
  if [ -n "$PI_BR" ] && [ "$PI_BR" != "$br" ]; then
    echo "  ! Pi is on branch '$PI_BR' (expected '$br'); leaving untouched."
    return 0
  fi
  if [ "$force" -eq 1 ]; then
    pi_run "git -C $(q "$pw") fetch -q origin && git -C $(q "$pw") reset --hard -q $(q "origin/$br")"
  else
    pi_run "git -C $(q "$pw") fetch -q origin && git -C $(q "$pw") pull --ff-only -q origin $(q "$br")"
  fi
}

sync_rsync() {
  local lbl="$1" ld="$2" pd="$3" up="" dn="" c
  [ "$HAVE_RSYNC" -eq 0 ] && { log_res "$lbl" "SKIPPED (no rsync)"; return; }
  [ -d "$ld" ] && up="$(rsync "${RSYNC_OPTS[@]}" -n -i -e "$RSYNC_SSH" "$ld/" "$PI:$pd/" 2>/dev/null | grep -E '^[<>][fL]|^cL' || true)"
  pi_q "test -d $(q "$pd")" && dn="$(rsync "${RSYNC_OPTS[@]}" -n -i -e "$RSYNC_SSH" "$PI:$pd/" "$ld/" 2>/dev/null | grep -E '^[<>][fL]|^cL' || true)"
  [ -z "$up" ] && [ -z "$dn" ] && { echo "  In sync (rsync)."; log_res "$lbl" "IN SYNC (rsync)"; return; }
  [ -n "$up" ] && printf '%s\n' "$up" | head -n 8 | sed 's/^/    CT103->Pi: /'
  [ -n "$dn" ] && printf '%s\n' "$dn" | head -n 8 | sed 's/^/    Pi->CT103: /'
  c="$(ask "  Direction [1=CT103->Pi / 2=Pi->CT103 / 3=Newer wins / 4=Skip]: ")"
  case "$c" in
    1) pi_run "mkdir -p $(q "$pd")" && rsync "${RSYNC_OPTS[@]}" -e "$RSYNC_SSH" "$ld/" "$PI:$pd/" && log_res "$lbl" "RSYNC CT103->Pi" || log_res "$lbl" "ERROR (rsync)" ;;
    2) mkdir -p "$ld" && rsync "${RSYNC_OPTS[@]}" -e "$RSYNC_SSH" "$PI:$pd/" "$ld/" && log_res "$lbl" "RSYNC Pi->CT103" || log_res "$lbl" "ERROR (rsync)" ;;
    3) mkdir -p "$ld" && pi_run "mkdir -p $(q "$pd")" && rsync "${RSYNC_OPTS[@]}" -u -e "$RSYNC_SSH" "$ld/" "$PI:$pd/" && rsync "${RSYNC_OPTS[@]}" -u -e "$RSYNC_SSH" "$PI:$pd/" "$ld/" && log_res "$lbl" "RSYNC 2-WAY" || log_res "$lbl" "ERROR (rsync)" ;;
    *) log_res "$lbl" "SKIPPED (rsync)" ;;
  esac
}

list_ignored() {
  local mode="$1" dir="$2" is_root="$3" p r skip
  local cmd="git -C $(q "$dir") ls-files --others --ignored --exclude-standard --directory 2>/dev/null"
  { if [ "$mode" = "local" ]; then git -C "$dir" ls-files --others --ignored --exclude-standard --directory 2>/dev/null; else pi_q "[ -e $(q "$dir/.git") ] && $cmd || true"; fi; } | while IFS= read -r p; do
    p="${p%/}"; [ -z "$p" ] && continue
    case "$p" in .DS_Store|*/.DS_Store|node_modules|*/node_modules|*/node_modules/*|.romfs_stock_backup|*/.romfs_stock_backup|*/.romfs_stock_backup/*) continue ;; esac
    if [ "$is_root" -eq 1 ]; then
      skip=0; [ "$p" = "_repos" ] && skip=1
      for r in "${REPOS[@]}"; do [ "$r" != "." ] && { [ "$p" = "$r" ] || [[ "$p" == "$r/"* ]]; } && { skip=1; break; }; done
      [ "$skip" -eq 1 ] && continue
    fi
    printf '%s\n' "$p"
  done
}

sync_ignored() {
  local lbl="$1" lw="$2" pw="$3" is_root="$4" p c up="" dn=""
  [ "$HAVE_RSYNC" -eq 1 ] && [ "$PI_EX" -eq 1 ] || return 0
  declare -A iseen=()
  local all=() lex=() pex=()
  while IFS= read -r p; do [ -n "$p" ] && [ -z "${iseen[$p]+x}" ] && { iseen["$p"]=1; all+=("$p"); }; done < <(list_ignored local "$lw" "$is_root"; list_ignored pi "$pw" "$is_root")
  [ "${#all[@]}" -eq 0 ] && return 0
  for p in "${all[@]}"; do [ -e "$lw/$p" ] && lex+=("$p"); done
  while IFS= read -r p; do [ -n "$p" ] && pex+=("$p"); done < <(printf '%s\n' "${all[@]}" | ssh "${SSH_OPTS[@]}" "$PI" "w=$(q "$pw"); while IFS= read -r i; do [ -n \"\$i\" ] && [ -e \"\$w/\$i\" ] && printf '%s\n' \"\$i\"; done" 2>/dev/null || true)
  [ "${#lex[@]}" -gt 0 ] && up="$(printf '%s\0' "${lex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -n -i -e "$RSYNC_SSH" "$lw/" "$PI:$pw/" 2>/dev/null | grep -E '^[<>][fL]|^cL' || true)"
  [ "${#pex[@]}" -gt 0 ] && dn="$(printf '%s\0' "${pex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -n -i -e "$RSYNC_SSH" "$PI:$pw/" "$lw/" 2>/dev/null | grep -E '^[<>][fL]|^cL' || true)"
  [ -z "$up" ] && [ -z "$dn" ] && return 0
  echo "  ! Gitignored files differ in $lbl:"
  [ -n "$up" ] && printf '%s\n' "$up" | head -n 6 | sed 's/^/    CT103->Pi: /'
  [ -n "$dn" ] && printf '%s\n' "$dn" | head -n 6 | sed 's/^/    Pi->CT103: /'
  c="$(ask "  Ignored [1=CT103->Pi / 2=Pi->CT103 / 3=Newer wins / 4=Skip]: ")"
  case "$c" in
    1) [ "${#lex[@]}" -gt 0 ] && printf '%s\0' "${lex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -e "$RSYNC_SSH" "$lw/" "$PI:$pw/"; log_res "$lbl [ignored]" "CT103->Pi" ;;
    2) [ "${#pex[@]}" -gt 0 ] && printf '%s\0' "${pex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -e "$RSYNC_SSH" "$PI:$pw/" "$lw/"; log_res "$lbl [ignored]" "Pi->CT103" ;;
    3) [ "${#lex[@]}" -gt 0 ] && printf '%s\0' "${lex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -u -e "$RSYNC_SSH" "$lw/" "$PI:$pw/"
       [ "${#pex[@]}" -gt 0 ] && printf '%s\0' "${pex[@]}" | rsync "${RSYNC_OPTS[@]}" --from0 --files-from=- -u -e "$RSYNC_SSH" "$PI:$pw/" "$lw/"; log_res "$lbl [ignored]" "2-WAY" ;;
    *) log_res "$lbl [ignored]" "SKIPPED" ;;
  esac
}

[ -d "$ROOT" ] || { echo "ERROR: Missing $ROOT" >&2; exit 1; }
echo "==> Connecting to $PI..."
pi_q "true" || { echo "ERROR: SSH to $PI failed." >&2; exit 1; }
HAVE_RSYNC=0
command -v rsync >/dev/null 2>&1 && pi_q "command -v rsync >/dev/null 2>&1" && HAVE_RSYNC=1
[ "$HAVE_RSYNC" -eq 0 ] && echo "  ! rsync missing on CT103 or Pi (non-Git/ignored files skipped)."

while IFS= read -r -d '' gp; do
  rel="${gp#"$ROOT"}"; rel="${rel#/}"; rel="${rel%/.git}"; rel="${rel%.git}"
  add_repo "${rel:-.}"
done < <(find "$ROOT" \( -name node_modules -o -name .romfs_stock_backup \) -prune -o -name .git -print0 -prune | sort -z)

pi_q "test -d $(q "$BARE_ROOT")" && add_repo "."
while IFS= read -r bf; do
  [[ "$bf" == "$BARE_BASE/"*".git" ]] || continue
  rel="${bf#"$BARE_BASE/"}"; add_repo "${rel%.git}"
done < <(pi_q "test -d $(q "$BARE_BASE") && find $(q "$BARE_BASE") -type d -name '*.git' -prune | sort || true")

for rel in "${REPOS[@]}"; do
  paths_for "$rel"; is_root=0; lbl="$rel"
  [ "$rel" = "." ] && { lbl="Homelab (root)"; is_root=1; }
  echo -e "\n=== Repo: $lbl ==="
  l_ex=0; [ -e "$LW/.git" ] && l_ex=1
  b_ex=0; pi_q "test -d $(q "$BP")" && b_ex=1

  if [ "$l_ex" -eq 0 ] && [ "$b_ex" -eq 1 ]; then
    c="$(ask "  Only on Pi. Clone to CT103? [1=Yes / 2=Skip]: ")"
    if [ "$c" = "1" ]; then
      mkdir -p "$(dirname "$LW")" && git clone -q -o "$REMOTE" "$PI:$BP" "$LW" && log_res "$lbl" "CLONED" || log_res "$lbl" "ERROR (clone)"
    else
      log_res "$lbl" "SKIPPED (only on Pi)"
    fi
    continue
  fi

  br="$(git -C "$LW" symbolic-ref --quiet --short HEAD 2>/dev/null || true)"
  [ -z "$br" ] && { echo "  ! Detached HEAD / no branch."; log_res "$lbl" "SKIPPED (no branch)"; continue; }

  if [ "$l_ex" -eq 1 ] && [ "$b_ex" -eq 0 ]; then
    c="$(ask "  New local repo. Create on Pi & push '$br'? [1=Yes / 2=Skip]: ")"
    [ "$c" = "1" ] || { log_res "$lbl" "SKIPPED (local only)"; continue; }
    if [ -n "$(git -C "$LW" status --porcelain)" ]; then
      git -C "$LW" status --short
      cc="$(ask "  Dirty local [1=Commit & push / 2=Committed only / 3=Skip]: ")"
      case "$cc" in
        1) msg="$(ask "  Msg (Enter=auto): ")"; git -C "$LW" add -A && git -C "$LW" commit -q -m "${msg:-sync: $STAMP}" || { log_res "$lbl" "ERROR (commit)"; continue; } ;;
        2) ;;
        *) log_res "$lbl" "SKIPPED"; continue ;;
      esac
    fi
    pi_run "mkdir -p $(q "$(dirname "$BP")") && git init --bare -q -b $(q "$br") $(q "$BP")" || { log_res "$lbl" "ERROR (pi init)"; continue; }
    git -C "$LW" remote get-url "$REMOTE" >/dev/null 2>&1 || git -C "$LW" remote add "$REMOTE" "$PI:$BP"
    if git -C "$LW" push -q -u "$REMOTE" "$br"; then
      PI_EX=0; update_pi_wc "$PW" "$BP" "$br" 0; sync_ignored "$lbl" "$LW" "$PW" "$is_root"; log_res "$lbl" "NEW->PUSHED"
    else
      log_res "$lbl" "ERROR (push)"
    fi
    continue
  fi

  exp="$PI:$BP"
  if ! cur="$(git -C "$LW" remote get-url "$REMOTE" 2>/dev/null)"; then
    git -C "$LW" remote add "$REMOTE" "$exp"
  elif [ "$cur" != "$exp" ]; then
    c="$(ask "  Remote '$REMOTE' is '$cur'. Update to '$exp'? [1=Yes / 2=Skip]: ")"
    [ "$c" = "1" ] && git -C "$LW" remote set-url "$REMOTE" "$exp" || { log_res "$lbl" "SKIPPED (remote mismatch)"; continue; }
  fi

  pi_state "$PW"; skip_pw=0
  if [ "$PI_EX" -eq 1 ] && [ "$PI_DIRTY" -eq 1 ]; then
    echo "  ! Uncommitted edits on Pi:"
    pi_q "git -C $(q "$PW") status --short" | sed 's/^/    /'
    c="$(ask "  Pi [1=Commit & push / 2=Leave untouched / 3=Skip repo]: ")"
    case "$c" in
      1) msg="$(ask "  Pi msg (Enter=auto): ")"
         pi_run "git -C $(q "$PW") add -A && git -C $(q "$PW") commit -q -m $(q "${msg:-sync(pi): $STAMP}") && git -C $(q "$PW") push -q origin $(q "${PI_BR:-$br}")" && { PI_DIRTY=0; PI_AHEAD=0; } || { echo "  ! Pi push rejected; leaving Pi untouched."; skip_pw=1; } ;;
      2) skip_pw=1 ;;
      *) log_res "$lbl" "SKIPPED (dirty Pi)"; continue ;;
    esac
  elif [ "$PI_EX" -eq 1 ] && [ "$PI_AHEAD" -gt 0 ]; then
    c="$(ask "  Pi has $PI_AHEAD unpushed commit(s). [1=Push Pi / 2=Leave untouched / 3=Skip]: ")"
    case "$c" in
      1) pi_run "git -C $(q "$PW") push -q origin $(q "${PI_BR:-$br}")" && PI_AHEAD=0 || { echo "  ! Pi push rejected."; skip_pw=1; } ;;
      2) skip_pw=1 ;;
      *) log_res "$lbl" "SKIPPED (unpushed Pi)"; continue ;;
    esac
  fi

  l_dirty=0
  if [ -n "$(git -C "$LW" status --porcelain)" ]; then
    l_dirty=1
    echo "  ! Uncommitted edits on CT103:"
    git -C "$LW" status --short | sed 's/^/    /'
    c="$(ask "  CT103 [1=Commit all / 2=Continue without / 3=Skip repo]: ")"
    case "$c" in
      1) msg="$(ask "  Msg (Enter=auto): ")"
         git -C "$LW" add -A && git -C "$LW" commit -q -m "${msg:-sync: $STAMP}" && l_dirty=0 || { log_res "$lbl" "ERROR (commit)"; continue; } ;;
      2) ;;
      *) log_res "$lbl" "SKIPPED (dirty CT103)"; continue ;;
    esac
  fi

  git -C "$LW" fetch -q --prune "$REMOTE" || { log_res "$lbl" "ERROR (fetch)"; continue; }
  if ! git -C "$LW" rev-parse --verify -q "refs/remotes/$REMOTE/$br" >/dev/null 2>&1; then
    git -C "$LW" push -q -u "$REMOTE" "$br" || { log_res "$lbl" "ERROR (push branch)"; continue; }
    pi_run "git -C $(q "$BP") symbolic-ref HEAD $(q "refs/heads/$br")" >/dev/null 2>&1 || true
    [ "$skip_pw" -eq 0 ] && update_pi_wc "$PW" "$BP" "$br" 0
    sync_ignored "$lbl" "$LW" "$PW" "$is_root"; log_res "$lbl" "PUSHED NEW BRANCH"
    continue
  fi

  read -r behind ahead <<< "$(git -C "$LW" rev-list --left-right --count "refs/remotes/$REMOTE/$br...HEAD")"
  echo "  '$br': ahead=$ahead behind=$behind vs Pi"
  force=0; msg_s="IN SYNC"

  if [ "$ahead" -gt 0 ] && [ "$behind" -eq 0 ]; then
    git -C "$LW" push -q "$REMOTE" "$br" && msg_s="PUSHED ($ahead)" || { log_res "$lbl" "ERROR (push)"; continue; }
  elif [ "$ahead" -eq 0 ] && [ "$behind" -gt 0 ]; then
    if [ "$l_dirty" -eq 1 ]; then
      c="$(ask "  Dirty local blocks pull. [1=Stash & pull / 2=Skip]: ")"
      [ "$c" = "1" ] && git -C "$LW" stash push -q -u -m "sync-pi-$STAMP" || { log_res "$lbl" "SKIPPED (dirty blocks pull)"; continue; }
    fi
    git -C "$LW" pull -q --ff-only "$REMOTE" "$br" && msg_s="PULLED ($behind)" || { log_res "$lbl" "ERROR (pull)"; continue; }
  elif [ "$ahead" -gt 0 ] && [ "$behind" -gt 0 ]; then
    echo "  ! DIVERGED:"
    git -C "$LW" log --oneline -n 3 "$REMOTE/$br..HEAD" | sed 's/^/    CT103: /'
    git -C "$LW" log --oneline -n 3 "HEAD..$REMOTE/$br" | sed 's/^/    Pi:    /'
    c="$(ask "  [1=CT103->Pi (backup) / 2=Pi->CT103 (backup) / 3=Merge & push / 4=Skip]: ")"
    case "$c" in
      1) pi_run "git -C $(q "$BP") branch -f $(q "backup/sync-$STAMP") $(q "$br")" >/dev/null 2>&1 || true
         git -C "$LW" push -q --force-with-lease "$REMOTE" "$br" && { force=1; msg_s="OVERWROTE PI (backup)"; } || { log_res "$lbl" "ERROR (force push)"; continue; } ;;
      2) [ "$l_dirty" -eq 1 ] && git -C "$LW" stash push -q -u -m "sync-pi-$STAMP"
         git -C "$LW" branch -f "backup/sync-$STAMP" HEAD
         git -C "$LW" reset --hard -q "$REMOTE/$br" && msg_s="RESET TO PI (backup)" || { log_res "$lbl" "ERROR (reset)"; continue; } ;;
      3) [ "$l_dirty" -eq 1 ] && { echo "  ! Commit/stash local edits first."; log_res "$lbl" "SKIPPED (dirty)"; continue; }
         if git -C "$LW" merge -q --no-edit "$REMOTE/$br"; then
           git -C "$LW" push -q "$REMOTE" "$br" && msg_s="MERGED & PUSHED" || { log_res "$lbl" "ERROR (push after merge)"; continue; }
         else
           echo "  ! Merge conflict. Resolve in VS Code and re-run."; log_res "$lbl" "CONFLICT"; continue
         fi ;;
      *) log_res "$lbl" "SKIPPED (diverged)"; continue ;;
    esac
  fi

  [ "$skip_pw" -eq 0 ] && ! update_pi_wc "$PW" "$BP" "$br" "$force" && msg_s="$msg_s (warn: Pi wc)"
  log_res "$lbl" "$msg_s"
  sync_ignored "$lbl" "$LW" "$PW" "$is_root"
done

declare -A DSEEN=()
DIRS=()
if [ -d "$ROOT/_repos" ]; then
  while IFS= read -r -d '' d; do n="$(basename "$d")"; [ -z "${DSEEN[$n]+x}" ] && { DSEEN["$n"]=1; DIRS+=("$n"); }; done < <(find "$ROOT/_repos" -mindepth 1 -maxdepth 1 -type d -print0 | sort -z)
fi
while IFS= read -r n; do [ -n "$n" ] && [ -z "${DSEEN[$n]+x}" ] && { DSEEN["$n"]=1; DIRS+=("$n"); }; done < <(pi_q "test -d $(q "$PI_ROOT/_repos") && find $(q "$PI_ROOT/_repos") -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort || true")

for n in "${DIRS[@]}"; do
  rel="_repos/$n"; [ -n "${SEEN[$rel]+x}" ] && continue
  ld="$ROOT/$rel"; pd="$PI_ROOT/$rel"; bp="$BARE_BASE/$rel.git"
  lf=0; pf=0; has_files_local "$ld" && lf=1; has_files_pi "$pd" && pf=1
  [ "$lf" -eq 0 ] && [ "$pf" -eq 0 ] && { log_res "$rel" "SKIPPED (empty/node_modules)"; continue; }
  echo -e "\n=== Non-Git folder: $rel ==="
  if [ "$lf" -eq 1 ]; then
    c="$(ask "  [1=Git init & push / 2=Rsync raw / 3=Skip]: ")"
    case "$c" in
      1) [ -f "$ld/.gitignore" ] || printf 'node_modules/\n.romfs_stock_backup/\n.DS_Store\n' > "$ld/.gitignore"
         git -C "$ld" init -q -b main && git -C "$ld" add -A && git -C "$ld" commit -q -m "Initial commit: $STAMP" || { log_res "$rel" "ERROR (init)"; continue; }
         pi_run "mkdir -p $(q "$(dirname "$bp")") && git init --bare -q -b main $(q "$bp")" || { log_res "$rel" "ERROR (pi init)"; continue; }
         git -C "$ld" remote add "$REMOTE" "$PI:$bp"
         git -C "$ld" push -q -u "$REMOTE" main && { PI_EX=0; update_pi_wc "$pd" "$bp" "main" 0; log_res "$rel" "NEW GIT REPO"; } || log_res "$rel" "ERROR (push)" ;;
      2) sync_rsync "$rel" "$ld" "$pd" ;;
      *) log_res "$rel" "SKIPPED (non-Git)" ;;
    esac
  else
    sync_rsync "$rel" "$ld" "$pd"
  fi
done

echo -e "\n=== Summary ==="
printf '  %s\n' "${RESULTS[@]}"
