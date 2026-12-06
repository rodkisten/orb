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
# A admissão é controlada com a identidade do serviço, nunca como root.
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
control() {
  runuser -u orb-runner -- /opt/orb/runtime/bin/node /opt/orb/bin/orb-runner-admission.mjs "$1"
}
# Captura a identidade anterior para permitir recuperação comprovada.
identity() {
  /opt/orb/bin/orb-runner info | /opt/orb/runtime/bin/node -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); if(!/^[a-f0-9]{40}$/.test(s.releaseSha)) process.exit(1); console.log(s.releaseSha)'
}
if ! previous=$(identity); then
  record unhealthy_before_upgrade
  exit 1
fi
if [[ "$previous" == "$sha" && "$(realpath -e /opt/orb/runner-current)" == "/opt/orb/runner-releases/$sha" ]]; then
  # Uma tentativa anterior pode ter ativado a release sem reabrir a admissão.
  if systemctl is-active --quiet orb-runner.service && control resume; then
    record already_active
    exit 0
  fi
  record resume_failed
  exit 1
fi
record draining
if ! control drain; then
  record drain_unavailable
  exit 1
fi
# Mantém o bloqueio em falhas inesperadas; o operador pode retomar explicitamente.
deadline=$((SECONDS + 600))
while true; do
  if ! status=$(control status); then
    record drain_failed
    exit 1
  fi
  if printf '%s' "$status" | /opt/orb/runtime/bin/node -e 'const s=JSON.parse(require("node:fs").readFileSync(0,"utf8")); process.exit(s.draining===1 && s.queued===0 && s.running===0 ? 0 : 1)'; then
    break
  fi
  if (( SECONDS >= deadline )); then
    if control resume; then record drain_timeout; else record resume_failed; fi
    exit 1
  fi
  sleep 2
done
record applying
if /usr/bin/bash "$root/deploy/runner/activate-release.sh"; then
  if control resume; then
    record completed
  else
    record resume_failed
    exit 1
  fi
else
  # Reabre somente se a identidade anterior e o link ativo forem confirmados.
  if systemctl is-active --quiet orb-runner.service && [[ "$(identity)" == "$previous" && "$(realpath -e /opt/orb/runner-current)" == "/opt/orb/runner-releases/$previous" ]]; then
    if control resume; then record failed_recovered; else record resume_failed; fi
  else
    record failed
  fi
  exit 1
fi
