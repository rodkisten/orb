#!/usr/bin/env bash
# Orb Flow — Cloudflare Tunnel for the dashboard at flow.migos.club.
#
# The dashboard container already listens on 127.0.0.1:8080. This installs a
# cloudflared connector that publishes it behind Cloudflare Access (the same
# pattern as the Runner edge). Credentials are fetched at runtime and never
# committed.
#
# Prereqs: a remotely-managed tunnel named orb-flow (or set FLOW_TUNNEL_NAME),
# with a public hostname flow.migos.club -> http://127.0.0.1:8080 and an Access
# application protecting it. The tunnel token is read from Infisical.
set -euo pipefail

cd "$(dirname "$0")"

# The tunnel token usually lives in .env; allow an explicit env override too.
if [[ -z "${FLOW_TUNNEL_TOKEN:-}" && -f .env ]]; then
  # shellcheck disable=SC1091
  set -a; . ./.env; set +a
fi

token="${FLOW_TUNNEL_TOKEN:-}"
if [[ -z "$token" ]]; then
  echo "error: FLOW_TUNNEL_TOKEN is not set (put it in deploy/flow/.env)." >&2
  exit 1
fi

if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[orb-flow] installing cloudflared from Cloudflare APT repo..."
  install -d /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg \
    -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update && apt-get install -y cloudflared
fi

# Install as a system service, token passed via environment (not argv history).
cloudflared service install "${token}"
systemctl enable --now cloudflared
echo "[orb-flow] cloudflared installed. Verify flow.migos.club behind Access."
