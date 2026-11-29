#!/usr/bin/env bash
set -euo pipefail
[[ $EUID -eq 0 ]] || exit 1
stage="$(realpath "${1:?stage required}")"
sha="${2:?sha required}"
[[ "$sha" =~ ^[a-f0-9]{40}$ && -f "$stage/.orb-release" && "$(cat "$stage/.orb-release")" == "$sha" ]] || exit 1
[[ -d /opt/orb && ! -L /opt/orb ]] || { echo "Initial provisioning required"; exit 1; }
exec 9>/run/lock/orb-mcp-release.lock
flock -n 9
next="/opt/orb-next-$sha"
previous="/opt/orb-previous"
[[ ! -e "$next" && ! -e "$previous" ]] || { echo "Review previous release before updating"; exit 1; }
install -d -m 0755 "$next"
cp -a "$stage/." "$next/"
chown -hR root:root "$next"
chmod -R a+rX,go-w "$next"
active=0
if systemctl is-active --quiet orb-mcp; then active=1; systemctl stop orb-mcp; fi
mv /opt/orb "$previous"
if ! mv "$next" /opt/orb; then
  mv "$previous" /opt/orb
  if ((active)); then systemctl start orb-mcp; fi
  exit 1
fi
# Keep the installed unit unchanged; unit upgrades are a separate operation.
if ((active)); then
  healthy=0
  if systemctl start orb-mcp; then
    for attempt in {1..15}; do
      if systemctl is-active --quiet orb-mcp && curl -fsS --max-time 2 "http://127.0.0.1:${ORB_VPS_HEALTH_PORT:-8788}/health" >/dev/null; then healthy=1; break; fi
      sleep 1
    done
  fi
  if ((!healthy)); then
    systemctl stop orb-mcp || true
    mv /opt/orb "$next"
    mv "$previous" /opt/orb
    systemctl start orb-mcp
    echo "Health check failed; previous release restored" >&2
    exit 1
  fi
fi
echo "Release $sha installed; previous retained at $previous"
