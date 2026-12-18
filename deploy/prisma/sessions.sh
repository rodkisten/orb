#!/usr/bin/env bash
set -Eeuo pipefail

umask 077

state="$HOME/.local/state/prisma-selkies/sessions"

name="prisma-sessions"
browser="prisma-selkies-lab"

mkdir -p -m 0700 "$state"

chmod 0700 "$state"

exec 9>"$state/.deployment.lock"

flock -n 9 || {
  echo "Prisma deployment already running"
  exit 1
}

health() {
  docker exec "$name" \
    node /opt/automation/session-healthcheck.mjs
}

exists() {
  docker inspect "$name" >/dev/null 2>&1
}

wait_ready() {
  local attempt

  for attempt in $(seq 1 30); do
    if health 2>/dev/null; then
      return 0
    fi

    sleep 1
  done

  docker logs --tail 30 "$name" >&2 || true
  return 1
}

start() {
  local image="$1"

  docker run -d \
    --name "$name" \
    --user "$(id -u):$(id -g)" \
    --network "container:$browser" \
    --restart unless-stopped \
    --stop-timeout 45 \
    --cap-drop ALL \
    --security-opt no-new-privileges \
    --read-only \
    --tmpfs /tmp:rw,nosuid,nodev,size=64m \
    --mount "type=bind,src=$state,dst=/run/prisma" \
    --memory 512m \
    --pids-limit 128 \
    "$image"
}

assert_idle() {
  local response

  response="$(health)"

  printf '%s' "$response" |
    node -e '
      const fs = require("node:fs");

      const state = JSON.parse(
        fs.readFileSync(0, "utf8"),
      );

      if (state.sessions !== 0) {
        console.error(
          "Refusing replacement with active sessions",
        );

        process.exit(1);
      }
    '
}

deploy() {
  local image="$1"
  local previous=""

  docker image inspect "$image" >/dev/null

  docker inspect "$browser" \
    --format '{{.State.Running}}' | grep -qx true

  if exists; then
    assert_idle

    previous="$(docker inspect "$name" \
      --format '{{.Image}}')"

    docker stop --timeout 45 "$name"
    docker rm "$name"
  fi

  if start "$image" && wait_ready; then
    printf '%s\n' "$image" > "$state/active-image"
    echo "PASS: Prisma sidecar ready"
    return 0
  fi

  docker rm -f "$name" >/dev/null 2>&1 || true

  if [[ -n "$previous" ]]; then
    echo "Restoring previous sidecar"

    start "$previous"
    wait_ready

    printf '%s\n' "$previous" > "$state/active-image"
  fi

  return 1
}

case "${1:-status}" in
  deploy)
    deploy "${2:?Image required}"
    ;;
  status)
    health
    ;;
  logs)
    docker logs --tail 50 "$name"
    ;;
  stop)
    assert_idle
    docker stop --timeout 45 "$name"
    ;;
  *)
    echo "Usage: sessions.sh deploy IMAGE|status|logs|stop"
    exit 2
    ;;
esac
