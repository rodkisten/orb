#!/usr/bin/env bash
set -euo pipefail

[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }

account_id=${CLOUDFLARE_ACCOUNT_ID:-549830258550a5d0ada2e37040751904}
tunnel_id=${ORB_RUNNER_TUNNEL_ID:-093e0586-579d-455f-91eb-702eb656664e}
node=/opt/orb/runtime/bin/node

install_cloudflared() {
  if command -v cloudflared >/dev/null; then
    cloudflared --version
    return
  fi

  echo "━━━ INSTALL CLOUDFLARED ━━━"
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates curl
  install -d -m 0755 /usr/share/keyrings
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg \
    -o /usr/share/keyrings/cloudflare-main.gpg
  printf '%s\n' \
    'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y cloudflared
  cloudflared --version
}

fetch_tunnel_token() {
  local api_token=${CLOUDFLARE_API_TOKEN:-}
  local response
  local status

  if [[ -z "$api_token" ]]; then
    read -r -s -p "Cloudflare API token: " api_token
    echo
  fi
  [[ -n "$api_token" ]] || {
    echo "Cloudflare API token is required" >&2
    return 1
  }

  response=$(mktemp)
  trap 'rm -f "$response"' RETURN

  status=$(curl -sS \
    -o "$response" \
    -w '%{http_code}' \
    -H "Authorization: Bearer $api_token" \
    "https://api.cloudflare.com/client/v4/accounts/$account_id/cfd_tunnel/$tunnel_id/token")

  unset api_token CLOUDFLARE_API_TOKEN

  if [[ "$status" != 200 ]]; then
    "$node" - "$status" "$response" <<'NODE' >&2
const fs = require("node:fs");
const status = process.argv[2];
const path = process.argv[3];
let detail = "Cloudflare API request failed";
try {
  const payload = JSON.parse(fs.readFileSync(path, "utf8"));
  const messages = [...(payload.errors ?? []), ...(payload.messages ?? [])]
    .map((item) => item?.message)
    .filter(Boolean);
  if (messages.length) detail += ": " + messages.join("; ");
} catch {}
console.error(detail + " (HTTP " + status + ")");
NODE
    return 1
  fi

  "$node" - "$response" <<'NODE'
const fs = require("node:fs");
const payload = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (!payload.success || typeof payload.result !== "string" || !payload.result) {
  process.exit(1);
}
process.stdout.write(payload.result);
NODE
}

install_cloudflared

token=${ORB_RUNNER_TUNNEL_TOKEN:-}
if [[ -z "$token" ]]; then
  echo "━━━ FETCH TUNNEL TOKEN ━━━"
  token=$(fetch_tunnel_token)
fi

[[ "$token" =~ ^[A-Za-z0-9._-]+$ ]] || {
  echo "Invalid tunnel token format" >&2
  exit 1
}

echo "━━━ INSTALL TUNNEL SERVICE ━━━"
umask 077
printf 'ORB_RUNNER_TUNNEL_TOKEN="%s"\n' "$token" > /etc/orb-runner-tunnel.env
unset token ORB_RUNNER_TUNNEL_TOKEN

install -m 0644 \
  "$(dirname "$0")/orb-runner-cloudflared.service" \
  /etc/systemd/system/orb-runner-cloudflared.service

systemctl daemon-reload
systemctl enable --now orb-runner-cloudflared

for attempt in {1..20}; do
  if systemctl is-active --quiet orb-runner-cloudflared; then
    echo "Orb Runner tunnel service is active"
    cloudflared --version
    exit 0
  fi
  printf 'Waiting for tunnel... %s/20\r' "$attempt"
  sleep 0.5
done

printf '\n' >&2
journalctl -u orb-runner-cloudflared -n 40 --no-pager >&2 || true
exit 1
