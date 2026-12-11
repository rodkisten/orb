#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
root=$(cd "$(dirname "$0")/../.." && pwd)
release_sha=$(git -C "$root" rev-parse HEAD)
[[ "$release_sha" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid release SHA" >&2; exit 1; }
test -f "$root/packages/runner-core/src/main.mjs"
test -x /opt/orb/runtime/bin/node
/opt/orb/runtime/bin/node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close()'
command -v docker >/dev/null
if systemctl is-active --quiet orb-runner; then
  echo "Stop orb-runner before upgrading" >&2
  exit 1
fi
id orb-runner >/dev/null 2>&1 || useradd --system --home-dir /var/lib/orb-runner --shell /usr/sbin/nologin orb-runner
# Install a pinned compiler from the trusted Orb release, never a target checkout.
test -f "$root/apps/api/node_modules/typescript/lib/typescript.js" || {
  echo "Install Orb workspace dependencies with the frozen lockfile before provisioning the runner" >&2
  exit 1
}
compiler=$(realpath "$root/apps/api/node_modules/typescript")
/opt/orb/runtime/bin/node -e 'const p=require(process.argv[1]); if(p.name!=="typescript" || p.version!=="5.9.3") process.exit(1)' "$compiler/package.json"
bash "$root/deploy/runner/provision-lifecycle-lock.sh"
install -d -m 0755 /opt/orb/packages/runner-core
install -d -m 0755 /opt/orb/packages/file-intelligence /opt/orb/node_modules
rm -rf /opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence
cp -RL "$compiler" /opt/orb/node_modules/typescript
cp -R "$root/packages/file-intelligence" /opt/orb/packages/file-intelligence
chown -R root:root /opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence
chmod -R go-w /opt/orb/node_modules/typescript /opt/orb/packages/file-intelligence
/opt/orb/runtime/bin/node -e 'require("/opt/orb/node_modules/typescript")'
install -d -m 0755 /opt/orb/bin
printf '%s\n' "$release_sha" > /opt/orb/RELEASE_SHA
chmod 0644 /opt/orb/RELEASE_SHA
chown root:root /opt/orb/RELEASE_SHA
install -d -m 0700 -o orb-runner -g orb-runner /var/lib/orb-runner
stage=$(mktemp -d /opt/orb/packages/runner-core/.stage.XXXXXX)
trap 'rm -rf -- "$stage"' EXIT
cp -R "$root/packages/runner-core/src" "$stage/src"
test -f "$stage/src/main.mjs"
/opt/orb/runtime/bin/node --check "$stage/src/main.mjs"
if [[ -d /opt/orb/packages/runner-core/src ]]; then
  mv /opt/orb/packages/runner-core/src "$stage/previous"
fi
if ! mv "$stage/src" /opt/orb/packages/runner-core/src; then
  if [[ -d "$stage/previous" ]]; then
    mv "$stage/previous" /opt/orb/packages/runner-core/src || { trap - EXIT; echo "Recovery files: $stage" >&2; exit 1; }
  fi
  exit 1
fi
install -m 0755 "$root/deploy/runner/control.sh" /opt/orb/bin/orb-runner
chown -R root:root /opt/orb/packages/runner-core /opt/orb/bin
chmod -R go-w /opt/orb/packages/runner-core /opt/orb/bin
install -m 0644 "$root/deploy/runner/orb-runner.service" /etc/systemd/system/orb-runner.service
if [[ ! -e /etc/orb-runner.env ]]; then
  install -m 0600 "$root/deploy/runner/runner.env.example" /etc/orb-runner.env
fi
systemctl daemon-reload
if systemctl is-active --quiet orb-runner; then
  echo "Runner files installed; service remains running."
else
  echo "Runner files installed; service state unchanged."
fi
echo "Runner release: $release_sha"
