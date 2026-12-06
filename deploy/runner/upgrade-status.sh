#!/usr/bin/env bash
set -euo pipefail
# Consulta administrativa somente leitura; não altera a fila.
[[ $EUID == 0 && $# == 0 ]] || { echo "Administrator only; no arguments" >&2; exit 1; }
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
systemctl show orb-runner-upgrade.service --property=ActiveState,SubState,Result
if [[ -f /opt/orb-admin/state/upgrade.status ]]; then
  cat /opt/orb-admin/state/upgrade.status
fi
