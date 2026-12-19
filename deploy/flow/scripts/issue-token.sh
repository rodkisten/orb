#!/usr/bin/env bash
# Orb Flow — issue a worker API token for the given tenant.
#
# Reads config from the shared flow-setup-config container. Emits the token on
# stdout ONLY; never write it to a tracked file. Store it in Infisical as
# FLOW_WORKER_TOKEN and restart the flow-worker service.
set -euo pipefail

cd "$(dirname "$0")"

: "${FLOW_TENANT_ID:?set FLOW_TENANT_ID (from dashboard Settings or setup-config output)}"

docker compose run --rm --no-deps flow-setup-config \
  /hatchet/hatchet-admin token create \
  --config /hatchet/config \
  --tenant-id "${FLOW_TENANT_ID}"
