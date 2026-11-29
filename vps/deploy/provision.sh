#!/usr/bin/env bash
set -euo pipefail
# Run as a non-root deployment user. Never copy local env files or git credentials.
[[ $EUID -ne 0 ]] || { echo "Run as a non-root deployment user"; exit 1; }
source_dir="$(git -C "${1:-.}" rev-parse --show-toplevel)"
sha="$(git -C "$source_dir" rev-parse HEAD)"
[[ -z "$(git -C "$source_dir" status --porcelain)" ]] || { echo "Commit local changes first"; exit 1; }
[[ ! -e /opt/orb ]] || { echo "/opt/orb exists; refusing to overwrite"; exit 1; }
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
git -C "$source_dir" archive "$sha" | tar -xf - -C "$stage"
(cd "$stage" && pnpm install --frozen-lockfile && pnpm --filter @orb/core typecheck && pnpm --filter @orb/vps typecheck && pnpm --filter @orb/vps test)
sudo install -d -m 0755 /opt/orb
sudo cp -a "$stage/." /opt/orb/
sudo chown -R root:root /opt/orb
sudo chmod -R a+rX,go-w /opt/orb
printf '%s\n' "$sha" | sudo tee /opt/orb/.orb-release >/dev/null
sudo bash /opt/orb/vps/deploy/install.sh
echo "Provisioned $sha; service remains inactive."
