#!/usr/bin/env bash
set -euo pipefail

STATE="$HOME/.local/state/prisma-selkies/automation"

umask 077

exec 9>"$STATE/batch.lock"

if ! flock -n 9; then
  printf '%s\n' '{"ok":false,"error":"Prisma busy"}'
  exit 75
fi

NAME="prisma-batch-$$"

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

timeout --signal=TERM --kill-after=5s 120s \
  docker run --rm -i \
    --name "$NAME" \
    --network container:prisma-selkies-lab \
    --cap-drop ALL \
    --security-opt no-new-privileges \
    --read-only \
    --tmpfs /tmp:rw,nosuid,nodev,size=64m \
    --memory 512m \
    --pids-limit 128 \
    orb-prisma-automation:v1
