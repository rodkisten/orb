#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"

bad="$(
  git ls-files apps/prisma/runtime \
    | grep -E '\.(sqlite|sqlite3|db)(-(wal|shm|journal))?$' \
    || true
)"

if [[ -n "$bad" ]]; then
  printf 'Tracked runtime databases:\n%s\n' "$bad" >&2
  exit 1
fi

bad="$(
  find apps/prisma/runtime \
    -path '*/node_modules' -prune -o \
    -type f \
    \( -name '*.sqlite' \
       -o -name '*.sqlite-*' \
       -o -name '*.sqlite3' \
       -o -name '*.sqlite3-*' \
       -o -name '*.db' \
       -o -name '*.db-*' \) \
    -print
)"

if [[ -n "$bad" ]]; then
  printf 'Leaked runtime databases:\n%s\n' "$bad" >&2
  exit 1
fi

echo "STORAGE_HYGIENE_OK"
