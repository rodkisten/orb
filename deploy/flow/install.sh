#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

fail() {
  printf '[orb-flow] error: %s\n' "$1" >&2
  exit 1
}

[[ -f .env ]] || fail 'Missing .env'
# Compose parses dotenv without executing it as shell code.
# Suppress resolved configuration, which contains credentials.
config="$(docker compose config --format json)" || fail 'Invalid compose configuration'
if ! printf '%s' "$config" | node -e '
  let input = "";
  process.stdin.on("data", chunk => input += chunk);
  process.stdin.on("end", () => {
    try {
      const env = JSON.parse(input).services["flow-postgres"].environment;
      const password = env.POSTGRES_PASSWORD;
      if (typeof password !== "string" ||
          !/^[A-Za-z0-9_-]{32,}$/.test(password) ||
          /change.?me|placeholder|infisical|password/i.test(password)) {
        process.exitCode = 1;
      }
    } catch {
      process.exitCode = 1;
    }
  });
'; then
  fail 'Use a URL-safe database secret of at least 32 characters'
fi
unset config

echo '[orb-flow] pulling pinned images'
timeout 900 docker compose pull
echo '[orb-flow] starting services and migration dependencies'
timeout 600 docker compose up -d flow-engine flow-dashboard

echo '[orb-flow] waiting for engine and dashboard'
ready=0
for ((attempt = 0; attempt < 40; attempt++)); do
  if timeout 5 docker compose exec -T flow-engine /hatchet/hatchet-engine healthcheck >/dev/null 2>&1 &&
     curl --fail --silent --max-time 5 --output /dev/null http://127.0.0.1:8080/; then
    ready=1
    break
  fi
  sleep 3
done
[[ "$ready" == 1 ]] || fail 'Engine or dashboard readiness failed'
docker compose ps
echo '[orb-flow] engine and dashboard ready'
