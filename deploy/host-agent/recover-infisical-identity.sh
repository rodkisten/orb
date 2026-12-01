#!/usr/bin/env bash

# ==============================================================================
# Recupera a Machine Identity do Infisical usada pelo MCP nativo da VPS e a
# sincroniza com o Host Agent e com os environments do GitHub.
#
# Este script existe para a ponte root -> usuário "rod":
# - /etc/orb-mcp.env é privado e pertence ao serviço privilegiado;
# - orb-host-agent roda sem privilégios e não consegue ler esse arquivo;
# - nenhum Client ID, Client Secret ou access token é impresso.
# ==============================================================================

set -euo pipefail

# Exige root porque a origem das credenciais é intencionalmente privada.
if [[ $EUID -ne 0 ]]; then
  printf 'Execute com sudo: sudo bash %s\n' "$0" >&2
  exit 2
fi

readonly source_env="/etc/orb-mcp.env"
readonly target_env="/home/rod/.config/orb-host-agent/env"
readonly local_api="http://127.0.0.1:8093"
readonly project_id="29b995b4-85d7-4afc-9913-6480500f9a5a"

# Garante que as dependências usadas pelo recovery existem antes de tocar em
# qualquer arquivo persistente.
for command_name in python3 curl jq runuser; do
  command -v "$command_name" >/dev/null 2>&1 || {
    printf 'Dependência ausente: %s\n' "$command_name" >&2
    exit 1
  }
done

[[ -r "$source_env" ]] || {
  printf 'Arquivo de origem indisponível: %s\n' "$source_env" >&2
  exit 1
}

# Cria uma área temporária root-only para respostas HTTP e backup do env atual.
tmp=$(mktemp -d)
chmod 0700 "$tmp"
trap 'rm -rf -- "$tmp"' EXIT

# Lê somente uma chave conhecida do EnvironmentFile. O parser não executa o
# conteúdo do arquivo, evitando "source" de configuração mesmo sendo root-owned.
read_env_value() {
  local key="$1"

  python3 - "$source_env" "$key" <<'PY'
import shlex
import sys

path, wanted = sys.argv[1], sys.argv[2]

with open(path, "r", encoding="utf-8") as handle:
    for raw in handle:
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        if "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key.strip() != wanted:
            continue
        value = value.strip()
        if value and value[0] in {"'", '"'}:
            parsed = shlex.split(value, posix=True)
            value = parsed[0] if parsed else ""
        sys.stdout.write(value)
        raise SystemExit(0)

raise SystemExit(1)
PY
}

# Recupera os valores apenas para variáveis de memória deste processo.
client_id=$(read_env_value INFISICAL_CLIENT_ID) || {
  printf 'INFISICAL_CLIENT_ID ausente em %s\n' "$source_env" >&2
  exit 1
}

client_secret=$(read_env_value INFISICAL_CLIENT_SECRET) || {
  printf 'INFISICAL_CLIENT_SECRET ausente em %s\n' "$source_env" >&2
  exit 1
}

[[ -n "$client_id" && -n "$client_secret" ]] || {
  printf 'Machine Identity vazia em %s\n' "$source_env" >&2
  exit 1
}

# Valida primeiro contra o Infisical local. Nada é persistido se Universal Auth
# ou a leitura de prod/orb falhar.
CLIENT_ID="$client_id" CLIENT_SECRET="$client_secret" jq -n   '{clientId:env.CLIENT_ID,clientSecret:env.CLIENT_SECRET}'   > "$tmp/login.json"

status=$(curl --silent --show-error   --max-time 10   --output "$tmp/auth.json"   --write-out '%{http_code}'   --header 'Content-Type: application/json'   --data-binary @"$tmp/login.json"   "$local_api/api/v1/auth/universal-auth/login")

[[ "$status" == 200 ]] || {
  printf 'Universal Auth local rejeitado: HTTP %s\n' "$status" >&2
  exit 1
}

access_token=$(jq -er '.accessToken' "$tmp/auth.json") || {
  printf 'Resposta de Universal Auth sem access token.\n' >&2
  exit 1
}

# Guarda o Bearer em arquivo 0600 para evitar colocá-lo diretamente na linha de
# comando do curl.
printf 'Authorization: Bearer %s\n' "$access_token" > "$tmp/auth-header"
chmod 0600 "$tmp/auth-header"

status=$(curl --silent --show-error   --max-time 10   --output "$tmp/secrets.json"   --write-out '%{http_code}'   --get   --header @"$tmp/auth-header"   --data-urlencode "workspaceId=$project_id"   --data-urlencode 'environment=prod'   --data-urlencode 'include_imports=false'   --data-urlencode 'secretPath=/orb'   "$local_api/api/v3/secrets/raw")

[[ "$status" == 200 ]] || {
  printf 'Leitura local de prod/orb rejeitada: HTTP %s\n' "$status" >&2
  exit 1
}

jq -e '
  .secrets |
  any(.secretKey == "ORB_GITHUB_APP_ID" and (.secretValue | length > 0))
' "$tmp/secrets.json" >/dev/null || {
  printf 'A Machine Identity autenticou, mas não consegue ler prod/orb.\n' >&2
  exit 1
}

printf '✓ Machine Identity validada no Infisical local.\n'

# Mantém um backup apenas durante esta execução para permitir rollback se o
# Host Agent não subir saudável com a nova configuração.
if [[ -e "$target_env" ]]; then
  cp --preserve=mode,ownership "$target_env" "$tmp/host-agent.env.backup"
fi

# Atualiza somente as quatro chaves gerenciadas. O Python faz replace atômico
# para nunca deixar um EnvironmentFile parcialmente escrito.
TARGET_ENV="$target_env" CLIENT_ID="$client_id" CLIENT_SECRET="$client_secret" LOCAL_API="$local_api" python3 <<'PY'
import os
from pathlib import Path
import tempfile

path = Path(os.environ["TARGET_ENV"])
updates = {
    "INFISICAL_API_URL": os.environ["LOCAL_API"],
    "INFISICAL_DOMAIN": os.environ["LOCAL_API"],
    "INFISICAL_CLIENT_ID": os.environ["CLIENT_ID"],
    "INFISICAL_CLIENT_SECRET": os.environ["CLIENT_SECRET"],
}

path.parent.mkdir(parents=True, exist_ok=True)

try:
    existing = path.read_text(encoding="utf-8").splitlines()
except FileNotFoundError:
    existing = []

result = []
for line in existing:
    key = line.split("=", 1)[0] if "=" in line else None
    if key not in updates:
        result.append(line)

for key, value in updates.items():
    result.append(f"{key}={value}")

fd, temporary_name = tempfile.mkstemp(
    dir=path.parent,
    prefix=".env-infisical-",
    text=True,
)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        handle.write("\n".join(result) + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.chmod(temporary_name, 0o600)
    os.replace(temporary_name, path)
finally:
    try:
        os.unlink(temporary_name)
    except FileNotFoundError:
        pass
PY

chown rod:rod "$target_env"
chmod 0600 "$target_env"

# Reinicia o systemd --user do rod usando o barramento correto mesmo estando
# dentro de um shell root.
rod_uid=$(id -u rod)

user_systemctl() {
  runuser -u rod -- env     HOME=/home/rod     XDG_RUNTIME_DIR="/run/user/$rod_uid"     DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$rod_uid/bus"     systemctl --user "$@"
}

if ! user_systemctl restart orb-host-agent; then
  printf 'Falha ao reiniciar orb-host-agent; restaurando configuração anterior.\n' >&2
  if [[ -e "$tmp/host-agent.env.backup" ]]; then
    cp "$tmp/host-agent.env.backup" "$target_env"
    chown rod:rod "$target_env"
    chmod 0600 "$target_env"
    user_systemctl restart orb-host-agent || true
  fi
  exit 1
fi

# Aguarda a API local do Host Agent e exige a prova completa da Machine Identity.
healthy=0
for _ in $(seq 1 20); do
  if info=$(runuser -u rod -- env HOME=/home/rod     /home/rod/.local/bin/orb-host-agent info 2>/dev/null); then
    if jq -e '
      .infisical.machineIdentity.configured == true and
      .infisical.machineIdentity.localLogin == "succeeded" and
      .infisical.machineIdentity.canReadOrbSecrets == true
    ' <<< "$info" >/dev/null; then
      healthy=1
      break
    fi
  fi
  sleep 1
done

if [[ $healthy -ne 1 ]]; then
  printf 'Host Agent não validou a Machine Identity; fazendo rollback.\n' >&2
  if [[ -e "$tmp/host-agent.env.backup" ]]; then
    cp "$tmp/host-agent.env.backup" "$target_env"
    chown rod:rod "$target_env"
    chmod 0600 "$target_env"
    user_systemctl restart orb-host-agent || true
  fi
  exit 1
fi

printf '✓ Host Agent validou Universal Auth e leitura de prod/orb.\n'

# Repara também os secrets do GitHub Actions. Isso restaura o workflow
# sync-host-infisical.yml, que falhou quando as credenciais antigas retornaram
# HTTP 401. A autenticação do gh pertence ao usuário rod, não ao root.
if runuser -u rod -- env HOME=/home/rod gh auth status >/dev/null 2>&1; then
  for environment in infisical-bootstrap production; do
    printf '%s' "$client_id" |
      runuser -u rod -- env HOME=/home/rod gh secret set         ORB_INFISICAL_CLIENT_ID         --repo rodkisten/orb         --env "$environment"

    printf '%s' "$client_secret" |
      runuser -u rod -- env HOME=/home/rod gh secret set         ORB_INFISICAL_CLIENT_SECRET         --repo rodkisten/orb         --env "$environment"
  done
  printf '✓ Machine Identity sincronizada nos environments do GitHub.\n'
else
  printf '⚠ gh do usuário rod não está autenticado; Host Agent foi corrigido, mas os secrets do GitHub não foram sincronizados.\n' >&2
fi

# Limpa as cópias em memória o quanto antes. Os temporários são removidos pelo
# trap root-only definido no início.
unset client_id client_secret access_token

printf '✓ Recovery concluído sem expor credenciais.\n'
