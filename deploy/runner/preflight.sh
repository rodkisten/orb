#!/usr/bin/env bash
set -euo pipefail
for cmd in node git docker; do command -v "$cmd" >/dev/null || { echo "Missing: $cmd" >&2; exit 1; }; done
node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close()'
docker info >/dev/null
docker buildx version
docker buildx inspect "${ORB_RUNNER_BUILDER:-orb-isolated}" >/dev/null
echo "Runner prerequisites available"
