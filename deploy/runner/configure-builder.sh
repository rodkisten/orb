#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
name=orb-restricted
if docker buildx inspect "$name" >/dev/null 2>&1; then
  echo "Builder already exists; inspect its configuration before use."
  exit 1
fi
docker buildx create --name "$name" --driver docker-container \
  --driver-opt memory=2g --driver-opt cpu-quota=100000 \
  --buildkitd-config "$PWD/buildkitd.toml" \
  --buildkitd-flags '--debug=false'
docker buildx inspect "$name" --bootstrap
echo "Verify no insecure entitlements are enabled before use."
