#!/usr/bin/env bash
set -Eeuo pipefail

HERE=$(builtin cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && builtin pwd -P)
RUNTIME=$(realpath "$HERE/../runtime")
MOSAICO=${MOSAICO_REPO:-"$HOME/code/mosaico"}
REVISION=${MOSAICO_REF:-74b83a65b1369135ad65fdac94ccfbbfb256e80e}

section() {
  printf '\n=== PRISMA | MOSAICO INTEGRATION | %s ===\n' "$1"
}

git -C "$MOSAICO" cat-file -e "$REVISION^{commit}"
SHA=$(git -C "$MOSAICO" rev-parse "$REVISION^{commit}")

REPORT=$(mktemp -d "${TMPDIR:-/tmp}/prisma-mosaico.XXXXXXXX")
FIXTURE="$REPORT/mosaico"
CREATED_FILES=()

cleanup() {
  local status=$?
  trap - EXIT

  if [[ -d "$FIXTURE" ]]; then
    for name in "${CREATED_FILES[@]}"; do
      rm -f -- "$FIXTURE/apps/api/$name"
    done

    if [[ -z "$(git -C "$FIXTURE" status --porcelain)" ]]; then
      git -C "$MOSAICO" worktree remove "$FIXTURE" || {
        echo "FIXTURE CLEANUP FAILED: $FIXTURE"
        if (( status == 0 )); then
          status=1
        fi
      }
    else
      echo "FIXTURE PRESERVED: $FIXTURE"
    fi
  fi

  echo "INTEGRATION_REPORT=$REPORT"
  exit "$status"
}

trap cleanup EXIT

section "FIXTURE"

git -C "$MOSAICO" worktree add \
  --detach "$FIXTURE" "$SHA"

echo "MOSAICO_SHA=$SHA"

(
  builtin cd -- "$FIXTURE"

  pnpm --config.enable-global-virtual-store=false \
    install --frozen-lockfile --prefer-offline
) > "$REPORT/install.log" 2>&1 || {
  tail -n 40 "$REPORT/install.log"
  exit 1
}

section "TEST"

API="$FIXTURE/apps/api"

for name in \
  mosaico-capture.mts \
  mosaico-capture.test.ts \
  mosaico-relay.test.ts \
  mosaico-dispatcher.test.ts \
  mosaico-coordinator.test.ts \
  prisma-integration.config.mts
do
  test ! -e "$API/$name"
done

copy_fixture() {
  local source="$1"
  local name="$2"

  test ! -e "$API/$name"
  test ! -L "$API/$name"

  CREATED_FILES+=("$name")
  cp -- "$source" "$API/$name"
}

copy_fixture "$HERE/mosaico-capture.mts" \
  mosaico-capture.mts

copy_fixture "$HERE/mosaico-capture.test.ts" \
  mosaico-capture.test.ts

copy_fixture "$HERE/mosaico-relay.test.ts" \
  mosaico-relay.test.ts

copy_fixture "$HERE/mosaico-dispatcher.test.ts" \
  mosaico-dispatcher.test.ts

copy_fixture "$HERE/mosaico-coordinator.test.ts" \
  mosaico-coordinator.test.ts

copy_fixture "$HERE/vitest.config.mts" \
  prisma-integration.config.mts

(
  builtin cd -- "$API"

  PRISMA_RUNTIME="$RUNTIME" NO_COLOR=1 \
    pnpm exec vitest run \
      --config prisma-integration.config.mts
) > "$REPORT/test.log" 2>&1 || {
  tail -n 80 "$REPORT/test.log"
  exit 1
}

grep -E \
  'PASS:|REAL MIGRATIONS:|E2E:|OUTBOX ENTRIES:|CAPTURED TWEETS:|EXTERNAL HTTP REQUESTS:' \
  "$REPORT/test.log"

grep -Fq "E2E: 6/6 PASS" "$REPORT/test.log"

grep -E 'Test Files|Tests ' "$REPORT/test.log"

section "DURABLE RELAY REGRESSIONS"

bash "$HERE/run-relay-regressions.sh" \
  "$API" "$REPORT"

echo "INTEGRATION: PASS"
