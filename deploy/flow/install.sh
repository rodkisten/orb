#!/usr/bin/env bash
# Orb Flow — install/start the self-hosted Hatchet OSS stack.
#
# Idempotent. Pulls pinned images, migrates the DB, generates config once, then
# starts engine + dashboard. Publishes nothing beyond the VPS loopback; external
# access is provided by Cloudflare Tunnel (see install-tunnel.sh).
set -euo pipefail

cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo "error: deploy/flow/.env is missing. Copy .env.example and populate it from Infisical." >&2
  exit 1
fi

# Fail fast on placeholder secrets rather than starting an insecure instance.
if grep -q "CHANGE_ME_FROM_INFISICAL" .env; then
  echo "error: .env still contains placeholder credentials." >&2
  exit 1
fi

echo "[orb-flow] pulling pinned images..."
docker compose pull

echo "[orb-flow] running migrations + config generation..."
docker compose up -d flow-migrate
docker compose wait flow-migrate || true
docker compose up -d flow-setup-config
docker compose wait flow-setup-config || true

echo "[orb-flow] starting engine + dashboard..."
docker compose up -d flow-engine flow-dashboard

echo "[orb-flow] waiting for engine healthcheck..."
for _ in $(seq 1 30); do
  status=$(docker inspect --format '{{.State.Health.Status}}' \
    "$(docker compose ps -q flow-engine)" 2>/dev/null || echo "starting")
  [[ "$status" == "healthy" ]] && break
  sleep 3
done

docker compose ps
echo "[orb-flow] dashboard should be reachable on 127.0.0.1:8080 (via flow.migos.club tunnel)."
