#!/usr/bin/env bash
set -Eeuo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"

source="$root/browser/automation"
target="$root/packages/host-agent/src/prisma-transport"

mkdir -p "$target"

files=(
  session-client.mjs
  session-protocol.mjs
  session-host-bridge.mjs
)

for file in "${files[@]}"; do
  if [[ "${1:-}" == "--check" ]]; then
    cmp "$source/$file" "$target/$file"
  else
    install -m 0644 "$source/$file" "$target/$file"
  fi
done

printf 'PASS: Prisma transport synchronized\n'
