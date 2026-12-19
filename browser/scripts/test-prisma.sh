#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${1:?Usage: test-prisma.sh IMAGE}"

docker run --rm \
  --network none \
  --shm-size 1g \
  --cap-drop ALL \
  --cap-add SYS_CHROOT \
  --security-opt no-new-privileges:true \
  --security-opt "seccomp=$ROOT/seccomp_profile.json" \
  --env ORB_BROWSER_EXECUTABLE=/usr/bin/google-chrome-stable \
  --entrypoint node \
  -w /opt/prisma \
  "$IMAGE" --test
