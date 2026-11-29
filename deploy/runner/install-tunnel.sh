#!/usr/bin/env bash
set -euo pipefail

[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
command -v cloudflared >/dev/null || {
  echo "cloudflared is required before installing the tunnel service" >&2
  exit 1
}

token=${ORB_RUNNER_TUNNEL_TOKEN:-}
if [[ -z "$token" ]]; then
  read -r -s -p "Cloudflare Tunnel token: " token
  echo
fi

[[ "$token" =~ ^[A-Za-z0-9._-]+$ ]] || {
  echo "Invalid tunnel token format" >&2
  exit 1
}

umask 077
printf 'ORB_RUNNER_TUNNEL_TOKEN="%s"\n' "$token" > /etc/orb-runner-tunnel.env
install -m 0644 "$(dirname "$0")/orb-runner-cloudflared.service" /etc/systemd/system/orb-runner-cloudflared.service
systemctl daemon-reload
systemctl enable --now orb-runner-cloudflared

for attempt in {1..20}; do
  if systemctl is-active --quiet orb-runner-cloudflared; then
    echo "Orb Runner tunnel service is active"
    exit 0
  fi
  printf 'Waiting for tunnel... %s/20\r' "$attempt"
  sleep 0.5
done

journalctl -u orb-runner-cloudflared -n 40 --no-pager >&2 || true
exit 1
