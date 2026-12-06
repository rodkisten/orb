#!/usr/bin/env bash
set -euo pipefail

host=${ORB_RUNNER_URL:-https://runner.orb.migos.club}
id=00000000-0000-4000-8000-000000000000

anonymous=$(curl -sS -o /dev/null -w '%{http_code}' "$host/" || true)
if [[ "$anonymous" != 403 ]]; then
  echo "Expected anonymous Access rejection (403), got $anonymous" >&2
  exit 1
fi

if [[ -n "${ORB_RUNNER_ACCESS_ID:-}" && -n "${ORB_RUNNER_ACCESS_SECRET:-}" ]]; then
  access_only=$(curl -sS -o /dev/null -w '%{http_code}' \
    -H "CF-Access-Client-Id: $ORB_RUNNER_ACCESS_ID" \
    -H "CF-Access-Client-Secret: $ORB_RUNNER_ACCESS_SECRET" \
    "$host/jobs/$id" || true)
  if [[ "$access_only" != 401 ]]; then
    echo "Expected Runner bearer rejection (401), got $access_only" >&2
    exit 1
  fi
fi

if [[ -n "${ORB_RUNNER_ACCESS_ID:-}" && -n "${ORB_RUNNER_ACCESS_SECRET:-}" && -n "${ORB_RUNNER_TOKEN:-}" ]]; then
  authenticated=$(curl -sS -o /dev/null -w '%{http_code}' \
    -H "CF-Access-Client-Id: $ORB_RUNNER_ACCESS_ID" \
    -H "CF-Access-Client-Secret: $ORB_RUNNER_ACCESS_SECRET" \
    -H "Authorization: Bearer $ORB_RUNNER_TOKEN" \
    "$host/jobs/$id" || true)
  if [[ "$authenticated" != 404 ]]; then
    echo "Expected authenticated nonexistent job response (404), got $authenticated" >&2
    exit 1
  fi
fi

echo "Orb Runner edge verified"
