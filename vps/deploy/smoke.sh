#!/usr/bin/env bash
set -euo pipefail

# Entrega a configuração protegida ao teste pelo systemd, sem passar secrets em argumentos.
release="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
exec systemd-run --quiet --wait --pipe --collect   -p User=orb-mcp -p NoNewPrivileges=yes -p ProtectHome=yes   -p EnvironmentFile=/etc/orb-mcp.env   /opt/orb-mcp-runtime/bin/node --import "$release/vps/node_modules/tsx/dist/loader.mjs" "$release/vps/smoke.ts"
