#!/usr/bin/env bash
set -euo pipefail
cd /opt/orb
case "${ORB_VPS_SECRET_PROVIDER:-environment}" in
  environment)
    exec pnpm --filter @orb/vps start
    ;;
  infisical)
    : "${INFISICAL_PROJECT_ID:?Missing Infisical project ID}"
    : "${INFISICAL_TOKEN:?Missing Infisical machine identity access token}"
    command -v infisical >/dev/null
    exec infisical run --projectId="$INFISICAL_PROJECT_ID" --env="${INFISICAL_ENV:-prod}" --path="${INFISICAL_SECRET_PATH:-/}" -- pnpm --filter @orb/vps start
    ;;
  *)
    echo "Unsupported secret provider" >&2
    exit 1
    ;;
esac
