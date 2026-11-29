#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }

root=$(cd "$(dirname "$0")/../.." && pwd)
node=/opt/orb/runtime/bin/node

echo "━━━ HOST AGENT TESTS ━━━"
"$node" --test "$root"/packages/host-agent/tests/*.test.mjs

systemctl stop orb-host-agent 2>/dev/null || true
bash "$root/deploy/host-agent/install.sh"
systemctl enable orb-host-agent >/dev/null
systemctl start orb-host-agent

for _ in {1..20}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8790/info || true)
  if [[ "$code" == 401 ]]; then
    echo "Host Agent healthy"
    /opt/orb/bin/orb-host-agent info
    exit 0
  fi
  sleep 0.5
done

journalctl -u orb-host-agent -n 60 --no-pager >&2 || true
exit 1
