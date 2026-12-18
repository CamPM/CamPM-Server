#!/bin/bash
# Deploy ct103-mcp (MCP server) to CT103. Finds the HA node, installs venv + unit, adds firewall rule, runs selftest.
set -euo pipefail
N=""
for h in 192.0.2.70 192.0.2.50 192.0.2.3; do
  N=$(ssh -o ConnectTimeout=5 root@$h "ha-manager status" 2>/dev/null | sed -n 's/.*ct:103 (\([a-z]*\),.*/\1/p') && [ -n "$N" ] && break
done
case $N in Homelab) IP=192.0.2.3;; node-b) IP=192.0.2.50;; node-c) IP=192.0.2.70;; *) echo "CT103 node not found (is it in HA?)"; exit 1;; esac
echo "CT103 is on $N ($IP)"
D=~/Homelab/ct103-mcp
scp $D/mcp_server.py $D/selftest.py $D/localai-mcp.service root@$IP:/tmp/
ssh root@$IP 'bash -s' <<'REMOTE'
set -euo pipefail
export SYSTEMD_PAGER=cat
hostname
pct exec 103 -- bash -c 'dpkg -s python3-venv >/dev/null 2>&1 || { apt-get update -qq && apt-get install -y -qq python3-venv; }'
pct exec 103 -- bash -c '[ -x /opt/localai/venv/bin/python ] || python3 -m venv /opt/localai/venv'
pct exec 103 -- /opt/localai/venv/bin/pip install -q 'mcp<2' requests # reviewed: mcp pinned below 2, versions saved to requirements.freeze
pct exec 103 -- bash -c '/opt/localai/venv/bin/pip freeze > /opt/localai/requirements.freeze; /opt/localai/venv/bin/pip list 2>/dev/null | grep -iE "^(mcp|requests|uvicorn|starlette) "'
pct exec 103 -- bash -c '[ -s /etc/localai/mcp_token ] || { umask 027; head -c 24 /dev/urandom | base64 | tr -d "=+/" > /etc/localai/mcp_token; }; chown root:mcp /etc/localai/mcp_token; chmod 640 /etc/localai/mcp_token'
pct push 103 /tmp/mcp_server.py /opt/localai/mcp_server.py --perms 0644
pct push 103 /tmp/selftest.py /opt/localai/selftest.py --perms 0644
pct push 103 /tmp/localai-mcp.service /etc/systemd/system/localai-mcp.service --perms 0644
F=/etc/pve/firewall/103.fw
if grep -q 'dport 8001' $F; then echo "firewall rule already present"; else
  cp $F /root/103.fw.bak-localai
  cp $F /tmp/103.fw.new
  sed -i '/^\[RULES\]/a IN ACCEPT -source 192.0.2.169 -p tcp -dport 8001 -log nolog' /tmp/103.fw.new
  cat /tmp/103.fw.new > $F
fi
cat $F
pct exec 103 -- bash -c 'systemctl daemon-reload && systemctl enable localai-mcp >/dev/null 2>&1 && systemctl restart localai-mcp; sleep 4; systemctl is-active localai-mcp; journalctl -u localai-mcp -n 8 --no-pager'
pct exec 103 -- runuser -u mcp -- /opt/localai/venv/bin/python /opt/localai/selftest.py
REMOTE
