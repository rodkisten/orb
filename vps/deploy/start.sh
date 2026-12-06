#!/usr/bin/env bash
set -euo pipefail

# Resolve os módulos no próprio release e usa o Node do PATH do systemd.
release="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
cd "$release"
exec node --import "$release/vps/node_modules/tsx/dist/loader.mjs" "$release/vps/server.ts"
