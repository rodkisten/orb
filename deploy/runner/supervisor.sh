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
# Registra o resultado atomicamente em diretório administrativo.
state=/opt/orb-admin/state
[[ -d "$state" && ! -L "$state" && "$(stat -c %u "$state")" == 0 ]] || exit 1
sha=$(git -C "$root" rev-parse HEAD)
record() {
  local temp
  temp=$(mktemp "$state/.upgrade-XXXXXXXX")
  printf '%s %s %s\n' "$1" "$sha" "$(date -u +%FT%TZ)" > "$temp"
  mv -Tf "$temp" "$state/upgrade.status"
}
record applying
if /usr/bin/bash "$root/deploy/runner/upgrade.sh"; then
  record completed
else
  record failed
  exit 1
fi
