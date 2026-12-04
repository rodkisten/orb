#!/usr/bin/env bash
set -euo pipefail

# Resolve um commit do checkout confiável e prepara o release sem privilégios.
[[ $EUID -ne 0 ]] || { echo "Run as deployment user"; exit 1; }
source_dir="$(git -C "${1:-.}" rev-parse --show-toplevel)"
sha="$(git -C "$source_dir" rev-parse HEAD)"
[[ -z "$(git -C "$source_dir" status --porcelain --untracked-files=no)" ]] || { echo "Clean checkout required"; exit 1; }
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
git -C "$source_dir" archive "$sha" | tar -xf - -C "$stage"

# Usa o lockfile do commit e conclui as verificações antes de tocar no systemd.
(
  cd "$stage"
  pnpm install --frozen-lockfile
  pnpm --filter @orb/core typecheck
  pnpm --filter @orb/mcp typecheck
  pnpm --filter @orb/vps typecheck
  pnpm --filter @orb/core test
  pnpm --filter @orb/vps test
)
printf '%s\n' "$sha" > "$stage/.orb-release"
sudo bash "$source_dir/vps/deploy/switch-release.sh" "$stage" "$sha"
