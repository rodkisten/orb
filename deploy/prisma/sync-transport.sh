#!/usr/bin/env bash
set -Eeuo pipefail

root="$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"

source="$root/packages/contracts/src/prisma"

targets=(
  "$root/apps/prisma/runtime"
  "$root/packages/host-agent/src/prisma-transport"
)

files=(
  session-client.mjs
  session-protocol.mjs
  session-host-bridge.mjs
)

mode="${1:---check}"

case "$mode" in
  --check|--write)
    ;;
  *)
    printf 'Usage: %s [--check|--write]\n' "$0" >&2
    exit 2
    ;;
esac

for file in "${files[@]}"; do
  [[ -f "$source/$file" && ! -L "$source/$file" ]]
done

for target in "${targets[@]}"; do
  [[ ! -L "$target" ]]

  if [[ "$mode" == "--write" ]]; then
    mkdir -p "$target"
  fi

  for file in "${files[@]}"; do
    [[ ! -L "$target/$file" ]]

    if [[ "$mode" == "--write" ]]; then
      install -m 0644 "$source/$file" "$target/$file"
    fi

    cmp "$source/$file" "$target/$file"
  done
done

printf 'PASS: Prisma canonical transport synchronized\n'
