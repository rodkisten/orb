#!/usr/bin/env bash
set -Eeuo pipefail
[[ $EUID == 0 && $# == 0 ]] || exit 1
root=/opt/orb-admin/source
base=/opt/orb/runner-releases
current=/opt/orb/runner-current
node=/opt/orb/runtime/bin/node
bash /opt/orb-admin/bin/supervisor-preflight.sh
sha=$(git -C "$root" rev-parse HEAD)
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 1
candidate="$base/$sha"
# Only activate after the supervisor has drained admission.
status=$(runuser -u orb-runner -- "$node" /opt/orb/bin/orb-runner-admission.mjs status)
printf '%s' "$status" | "$node" -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(s.draining!==1 || s.running!==0 || s.queued!==0) process.exit(1)'
# Prepare a fresh candidate; never silently reuse an existing directory.
bash "$root/deploy/runner/prepare-release.sh"
[[ -f "$candidate/packages/runner-core/src/main.mjs" ]] || exit 1
[[ "$(cat "$candidate/RELEASE_SHA")" == "$sha" ]] || exit 1
unit=/etc/systemd/system/orb-runner.service
backup=$(mktemp -d /opt/orb-admin/activation.XXXXXXXX)
cp -a "$unit" "$backup/unit"
cp -a /opt/orb/bin/orb-runner "$backup/control"
cp -a /etc/orb-runner.env "$backup/orb-runner.env"
previous=
if [[ -L "$current" ]]; then
  previous=$(readlink "$current")
  [[ "$previous" =~ ^/opt/orb/runner-releases/[a-f0-9]{40}$ ]] || exit 1
elif [[ -e "$current" ]]; then
  exit 1
fi
printf '%s\n' "$previous" > "$backup/previous"
swap() {
  local target=$1 temp
  temp=$(mktemp -d /opt/orb/.runner-link.XXXXXXXX)
  ln -s "$target" "$temp/current"
  mv -Tf "$temp/current" "$current"
  rmdir "$temp"
}
healthy() {
  local expected=$1 info
  for attempt in {1..30}; do
    if info=$(/opt/orb/bin/orb-runner info 2>/dev/null) &&
      printf '%s' "$info" | "$node" -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(s.releaseSha!==process.argv[1]) process.exit(1)' "$expected"; then
      return 0
    fi
    sleep 1
  done
  return 1
}
rollback() {
  local rc=$?
  trap - ERR
  echo "Activation failed; recovery snapshot: $backup" >&2
  systemctl stop orb-runner
  if [[ -n "$previous" ]]; then swap "$previous"; else rm -f "$current"; fi
  cp -a "$backup/unit" "$unit"
  install -m 0755 "$backup/control" /opt/orb/bin/orb-runner
  cp -a "$backup/orb-runner.env" /etc/orb-runner.env
  chown root:root /etc/orb-runner.env
  chmod 0600 /etc/orb-runner.env
  systemctl daemon-reload
  systemctl start orb-runner
  local old
  if [[ -n "$previous" ]]; then old=$(cat "$previous/RELEASE_SHA"); else old=$(cat /opt/orb/RELEASE_SHA); fi
  healthy "$old" || echo "Rollback health verification failed" >&2
  exit "$rc"
}
# Mantém os digests imutáveis já homologados no ambiente administrativo.
# A atualização das imagens ocorre em operação independente do runtime.
# Uma atualização de código não depende de build, registry ou GHCR.
# O snapshot do ambiente é preservado para o rollback de ativação.

bash "$root/deploy/runner/provision-lifecycle-lock.sh"
trap rollback ERR
systemctl stop orb-runner
swap "$candidate"
install -m 0644 "$root/deploy/runner/orb-runner-atomic.service" "$unit"
systemctl daemon-reload
systemctl start orb-runner
healthy "$sha"
install -m 0755 "$root/deploy/runner/control.sh" /opt/orb/bin/orb-runner
trap - ERR
echo "Atomic activation healthy: $sha"
