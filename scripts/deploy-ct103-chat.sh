#!/bin/bash
# Deploy ct103-chat to CT103. Usage: deploy-ct103-chat.sh        (full: venv, unit, firewall, restart, selftest)
#                                    deploy-ct103-chat.sh ui     (only static/ and config.json, no restart)
set -euo pipefail
MODE=${1:-full}
N=""
for h in 192.0.2.70 192.0.2.50 192.0.2.3; do
  N=$(ssh -o ConnectTimeout=5 root@$h "ha-manager status" 2>/dev/null | sed -n 's/.*ct:103 (\([a-z]*\),.*/\1/p') && [ -n "$N" ] && break
done
case $N in Homelab) IP=192.0.2.3;; node-b) IP=192.0.2.50;; node-c) IP=192.0.2.70;; *) echo "CT103 node not found (is it in HA?)"; exit 1;; esac
echo "CT103 is on $N ($IP), mode $MODE"
COPYFILE_DISABLE=1 tar -C ~/Homelab/ct103-chat -cf /tmp/ct103-chat.tar .
scp /tmp/ct103-chat.tar root@$IP:/tmp/ct103-chat.tar
ssh root@$IP "MODE=$MODE bash -s" <<'REMOTE'
set -euo pipefail
export SYSTEMD_PAGER=cat
hostname
rm -rf /tmp/ct103-chat; mkdir /tmp/ct103-chat; tar -xf /tmp/ct103-chat.tar -C /tmp/ct103-chat
pct exec 103 -- mkdir -p /opt/localai-chat/static
pct exec 103 -- rm -f /opt/localai-chat/index.html
for f in /tmp/ct103-chat/static/*; do [ -f "$f" ] && pct push 103 "$f" /opt/localai-chat/static/$(basename "$f") --perms 0644; done
pct exec 103 -- mkdir -p /opt/localai-chat/static/vendor
for f in /tmp/ct103-chat/static/vendor/*; do [ -f "$f" ] && pct push 103 "$f" /opt/localai-chat/static/vendor/$(basename "$f") --perms 0644; done; true
pct push 103 /tmp/ct103-chat/config.json /opt/localai-chat/config.json --perms 0644
pct exec 103 -- mkdir -p /opt/localai-chat/setup
pct push 103 /tmp/ct103-chat/setup/termux.sh /opt/localai-chat/setup/termux.sh --perms 0644
if [ "$MODE" = ui ]; then echo "ui files pushed, no restart needed. Reload the page."; exit 0; fi
pct exec 103 -- bash -c 'id chat >/dev/null 2>&1 || useradd --system --home-dir /opt/localai-chat --shell /usr/sbin/nologin chat; mkdir -p /opt/localai-chat /etc/localai-chat; chown chat:chat /opt/localai-chat; chown root:chat /etc/localai-chat; chmod 750 /etc/localai-chat'
pct exec 103 -- bash -c '[ -x /opt/localai-chat/venv/bin/python ] || runuser -u chat -- python3 -m venv /opt/localai-chat/venv'
pct exec 103 -- runuser -u chat -- /opt/localai-chat/venv/bin/pip install -q fastapi uvicorn httpx 'mcp<2' # reviewed: versions saved to requirements.freeze
pct exec 103 -- bash -c '/opt/localai-chat/venv/bin/pip freeze > /opt/localai-chat/requirements.freeze; /opt/localai-chat/venv/bin/pip list 2>/dev/null | grep -iE "^(fastapi|uvicorn|httpx|mcp|starlette) "'
pct exec 103 -- bash -c '[ ! -f /etc/localai/lms_token ] || mv /etc/localai/lms_token /etc/localai-chat/lms_token; cp /etc/localai/mcp_token /etc/localai-chat/mcp_token; chown root:chat /etc/localai-chat/*; chmod 640 /etc/localai-chat/*; ls -l /etc/localai-chat'
pct push 103 /tmp/ct103-chat/app.py /opt/localai-chat/app.py --perms 0644
pct push 103 /tmp/ct103-chat/selftest.py /opt/localai-chat/selftest.py --perms 0644
pct push 103 /tmp/ct103-chat/localai-chat.service /etc/systemd/system/localai-chat.service --perms 0644
F=/etc/pve/firewall/103.fw
if grep -q 'dport 8090' $F; then echo "firewall rule already present"; else
  cp $F /root/103.fw.bak-chat
  cp $F /tmp/103.fw.new
  sed -i '/^\[RULES\]/a IN ACCEPT -source 192.0.2.67 -p tcp -dport 8090 -log nolog' /tmp/103.fw.new
  cat /tmp/103.fw.new > $F
fi
cat $F
pct exec 103 -- bash -c 'systemctl daemon-reload && systemctl enable localai-chat >/dev/null 2>&1 && systemctl restart localai-chat; sleep 5; systemctl is-active localai-chat; journalctl -u localai-chat -n 8 --no-pager | cut -c1-200'
pct exec 103 -- runuser -u chat -- /opt/localai-chat/venv/bin/python /opt/localai-chat/selftest.py
REMOTE
