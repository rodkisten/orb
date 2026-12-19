#!/usr/bin/env bash
# Orb Flow — install/start the self-hosted Hatchet OSS stack.
#
# Idempotent. Pulls pinned images, migrates the DB, generates config once, then
# starts engine + dashboard. Publishes nothing beyond the VPS loopback; external
# access is provided by Cloudflare Tunnel (see install-tunnel.sh).
set -euo pipefail

cd "$(dirname "$0")"

if [[ ! -f .env ]]; then
  echo "error: deploy/flow/.env is missing. Copy .env.example and populate it." >&2
  exit 1
fi

echo "[orb-flow] pulling pinned images..."
docker compose pull

echo "[orb-flow] running migrations..."
docker compose run --rm flow-migrate

echo "[orb-flow] generating server config (idempotent)..."
docker compose run --rm flow-setup-config

echo "[orb-flow] starting engine + dashboard..."
docker compose up -d flow-engine flow-dashboard

echo "[orb-flow] waiting for the gRPC port on 127.0.0.1:7077..."
for _ in $(seq 1 40); do
  if (exec 3<>/dev/tcp/127.0.0.1/7077) 2>/dev/null; then
    echo "[orb-flow] engine is accepting connections."
    break
  fi
  sleep 3
done

docker compose ps
echo "[orb-flow] dashboard should be reachable on 127.0.0.1:8080 (via flow.migos.club tunnel)."
