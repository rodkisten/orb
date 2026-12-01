#!/usr/bin/env bash
set -Eeuo pipefail

[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
node=/opt/orb/runtime/bin/node
expected_sha=$(git -C "$root" rev-parse HEAD)
[[ "$expected_sha" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid release SHA" >&2; exit 1; }
backup=$(mktemp -d /opt/orb/runner-backup.XXXXXX)
was_active=false
desired_running=false

cleanup() {
  local status=$?
  if (( status == 0 )); then
    rm -rf "$backup"
  else
    echo "Recovery backup retained: $backup" >&2
  fi
}
trap cleanup EXIT

if systemctl is-active --quiet orb-runner; then
  was_active=true
fi
if [[ "$was_active" == true ]] || systemctl is-enabled --quiet orb-runner; then
  desired_running=true
fi

echo "━━━ RUNNER TESTS ━━━"
"$node" --test "$root"/packages/runner-core/tests/*.test.mjs

test -f "$root/packages/runner-core/src/main.mjs"
echo "━━━ SNAPSHOT ━━━"
if [[ -d /opt/orb/packages/runner-core/src ]]; then
  cp -a /opt/orb/packages/runner-core/src "$backup/src"
fi
if [[ -f /etc/systemd/system/orb-runner.service ]]; then
  cp -a /etc/systemd/system/orb-runner.service "$backup/orb-runner.service"
fi
if [[ -f /opt/orb/bin/orb-runner ]]; then
  cp -a /opt/orb/bin/orb-runner "$backup/control.sh"
fi
if [[ -f /opt/orb/RELEASE_SHA ]]; then
  cp -a /opt/orb/RELEASE_SHA "$backup/RELEASE_SHA"
fi

for component in /opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence; do
  if [[ -e "$component" ]]; then
    cp -a "$component" "$backup/$(basename "$component")"
  fi
done

rollback() {
  local status=$?
  trap - ERR
  echo "Upgrade failed; rolling back" >&2
  systemctl stop orb-runner 2>/dev/null || true
  if [[ -d "$backup/src" ]]; then
    rm -rf /opt/orb/packages/runner-core/src
    cp -a "$backup/src" /opt/orb/packages/runner-core/src
  fi
  if [[ -f "$backup/orb-runner.service" ]]; then
    cp -a "$backup/orb-runner.service" /etc/systemd/system/orb-runner.service
  fi
  if [[ -f "$backup/control.sh" ]]; then
    install -m 0755 "$backup/control.sh" /opt/orb/bin/orb-runner
  fi
  if [[ -f "$backup/RELEASE_SHA" ]]; then
    cp -a "$backup/RELEASE_SHA" /opt/orb/RELEASE_SHA
  else
    rm -f /opt/orb/RELEASE_SHA
  fi
  for component in /opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence; do
    rm -rf -- "$component"
    if [[ -e "$backup/$(basename "$component")" ]]; then
      cp -a "$backup/$(basename "$component")" "$component"
    fi
  done
  systemctl daemon-reload
  if [[ "$desired_running" == true ]]; then
    systemctl start orb-runner
    recovered=false
    for attempt in {1..20}; do
      if [[ "$(curl -s --max-time 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:8789/jobs || true)" == 401 ]]; then
        recovered=true
        break
      fi
      sleep 1
    done
    [[ "$recovered" == true ]] || { echo "Rollback health check failed" >&2; exit 1; }
  fi
  exit "$status"
}
trap rollback ERR

if [[ "$was_active" == true ]]; then
  systemctl stop orb-runner
fi

bash "$root/deploy/runner/install.sh"

if [[ "$desired_running" == true ]]; then
  systemctl start orb-runner
  for _ in {1..20}; do
    code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8789/jobs || true)
    if [[ "$code" == 401 ]]; then
      info=$(/opt/orb/bin/orb-runner info)
      installed_sha=$(cat /opt/orb/RELEASE_SHA)
      live_sha=$(printf '%s' "$info" | "$node" -e 'const fs = require("node:fs"); const info = JSON.parse(fs.readFileSync(0, "utf8")); if (!/^[a-f0-9]{40}$/.test(info.releaseSha ?? "")) process.exit(1); console.log(info.releaseSha)')
      if [[ "$live_sha" != "$expected_sha" ]]; then
        echo "Running service release mismatch: expected $expected_sha, got $live_sha" >&2
        false
      fi
      if [[ "$installed_sha" != "$expected_sha" ]]; then
        echo "Runner release mismatch: expected $expected_sha, got $installed_sha" >&2
        false
      fi
      # Keep rollback armed until the authenticated probe and release check pass.
      trap - ERR
      echo "Runner upgrade healthy"
      echo "Runner info: $info"
      exit 0
    fi
    printf 'Waiting for runner health... %s/20\r' "$((_ + 1))"
    sleep 0.5
  done
  printf '\n'
  journalctl -u orb-runner -n 40 --no-pager >&2 || true
  false
fi

trap - ERR
echo "Runner upgraded; service remains intentionally stopped"
