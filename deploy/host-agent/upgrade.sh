#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }

root=$(cd "$(dirname "$0")/../.." && pwd)
node=/opt/orb/runtime/bin/node
user=rod
home=/home/rod
uid=$(id -u "$user")

echo "━━━ HOST AGENT TESTS ━━━"
"$node" --test "$root"/packages/host-agent/tests/*.test.mjs

bash "$root/deploy/host-agent/install.sh"

for _ in {1..30}; do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8790/info || true)
  if [[ "$code" == 401 ]]; then
    echo "Host Agent user service healthy"
    runuser -u "$user" -- "$home/.local/bin/orb-host-agent" info
    exit 0
  fi
  sleep 0.5
done

runuser -u "$user" -- env   XDG_RUNTIME_DIR="/run/user/$uid"   DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus"   journalctl --user -u orb-host-agent -n 80 --no-pager >&2 || true
exit 1
