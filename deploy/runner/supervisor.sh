#!/usr/bin/env bash
set -euo pipefail

# Operação administrativa local, sem argumentos nem caminhos fornecidos pelo agente.
[[ $EUID == 0 && $# == 0 ]] || { echo "Administrator only; no arguments" >&2; exit 1; }
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077
root=/opt/orb-admin/source

# Serializa upgrades; não cria arquivos em diretórios controlados pelo usuário.
exec 9>/run/lock/orb-runner-supervisor.lock
flock -n 9 || { echo "Another runner upgrade is active" >&2; exit 1; }

# O administrador provisiona este helper em um caminho protegido por root.
 /usr/bin/bash /opt/orb-admin/bin/supervisor-preflight.sh

# Não faz fetch nem instala dependências como root: a release é preparada previamente.
# Exige confirmação operacional de que a fila foi drenada antes da execução.
echo "Upgrading administrator-prepared release"
exec /usr/bin/bash "$root/deploy/runner/upgrade.sh"
