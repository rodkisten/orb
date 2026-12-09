#!/usr/bin/env bash
set -euo pipefail
# Instala somente a partir do checkout administrativo previamente verificado.
[[ $EUID == 0 && $# == 0 ]] || { echo "Administrator only" >&2; exit 1; }
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077
root=/opt/orb-admin/source
[[ "$(realpath "${BASH_SOURCE[0]}")" == "$root/deploy/runner/install-supervisor.sh" ]] || {
  echo "Run from the trusted administrative checkout" >&2
  exit 1
}
bash "$root/deploy/runner/supervisor-preflight.sh"
# Não habilita nem inicia a unidade: o administrador decide quando atualizar.
install -d -o root -g root -m 0700 /opt/orb-admin/bin /opt/orb-admin/state
install -o root -g root -m 0700 "$root/deploy/runner/supervisor.sh" /opt/orb-admin/bin/supervisor.sh
install -o root -g root -m 0700 "$root/deploy/runner/supervisor-preflight.sh" /opt/orb-admin/bin/supervisor-preflight.sh
install -o root -g root -m 0700 "$root/deploy/runner/approve-upgrade.sh" /opt/orb-admin/bin/approve-upgrade.sh
install -o root -g root -m 0700 "$root/deploy/runner/upgrade-status.sh" /opt/orb-admin/bin/upgrade-status.sh
install -o root -g root -m 0644 "$root/deploy/runner/orb-runner-upgrade.service" /etc/systemd/system/orb-runner-upgrade.service
# O helper precisa ser legível pelo usuário de serviço, fora da árvore privada.
install -d -o root -g root -m 0755 /opt/orb/bin
install -o root -g root -m 0644 "$root/deploy/runner/admission-control.mjs" /opt/orb/bin/orb-runner-admission.mjs
bash "$root/deploy/runner/provision-lifecycle-lock.sh"
systemctl daemon-reload
echo "Supervisor installed; no runner restart performed"
