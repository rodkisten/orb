#!/usr/bin/env bash
set -euo pipefail
# Aprovação explícita do administrador; não lê arquivos controlados pelo solicitante.
[[ $EUID == 0 && $# == 0 ]] || { echo "Administrator only; no arguments" >&2; exit 1; }
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
/usr/bin/bash /opt/orb-admin/bin/supervisor-preflight.sh
# A unidade é fixa e não recebe argumentos nem variáveis do solicitante.
systemctl start --no-block orb-runner-upgrade.service
echo "Administrative upgrade scheduled; inspect the systemd journal"
