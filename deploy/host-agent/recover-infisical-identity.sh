#!/usr/bin/env bash

# ==============================================================================
# Recupera a autenticação do Infisical usada pelo MCP nativo da VPS e a
# sincroniza com o Host Agent e, quando possível, com GitHub Actions.
#
# O MCP nativo aceita dois modos:
#   1. Universal Auth: INFISICAL_CLIENT_ID + INFISICAL_CLIENT_SECRET
#   2. Compatibilidade: INFISICAL_TOKEN
#
# Este script:
# - nunca imprime Client ID, Client Secret, token de runtime ou access token;
# - valida a credencial contra o Infisical local antes de persistir;
# - exige leitura real de prod/orb;
# - faz rollback do env do Host Agent caso a validação final falhe.
# ==============================================================================

set -euo pipefail

# A origem é um EnvironmentFile root-only, portanto a ponte precisa de root.
if [[ $EUID -ne 0 ]]; then
  printf 'Execute com sudo: sudo bash %s\n' "$0" >&2
  exit 2
fi

readonly source_env="/etc/orb-mcp.env"
readonly target_env="/home/rod/.config/orb-host-agent/env"
readonly local_api="http://127.0.0.1:8093"
readonly project_id="29b995b4-85d7-4afc-9913-6480500f9a5a"

# Verifica apenas ferramentas obrigatórias para o recovery local.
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

# Área temporária root-only para bodies HTTP, headers e backup.
tmp=$(mktemp -d)
chmod 0700 "$tmp"
trap 'rm -rf -- "$tmp"' EXIT

# Lê uma chave conhecida do EnvironmentFile sem executar o arquivo com source.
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

# Valores ausentes viram string vazia para permitir fallback entre os modos.
client_id=$(read_env_value INFISICAL_CLIENT_ID || true)
client_secret=$(read_env_value INFISICAL_CLIENT_SECRET || true)
runtime_token=$(read_env_value INFISICAL_TOKEN || true)

# Um par Universal Auth incompleto nunca é usado.
if [[ -n "$client_id" && -z "$client_secret" ]] ||
   [[ -z "$client_id" && -n "$client_secret" ]]; then
  printf 'Universal Auth está incompleto em %s; tentando token de compatibilidade.\n' "$source_env" >&2
  client_id=""
  client_secret=""
fi

# Recebe o token efetivamente usado para a leitura de secrets.
access_token=""
auth_mode=""

# Primeiro tenta Universal Auth quando o par completo existe.
if [[ -n "$client_id" && -n "$client_secret" ]]; then
  CLIENT_ID="$client_id" CLIENT_SECRET="$client_secret" jq -n     '{clientId:env.CLIENT_ID,clientSecret:env.CLIENT_SECRET}'     > "$tmp/login.json"

  status=$(curl --silent --show-error     --max-time 10     --output "$tmp/auth.json"     --write-out '%{http_code}'     --header 'Content-Type: application/json'     --data-binary @"$tmp/login.json"     "$local_api/api/v1/auth/universal-auth/login")

  if [[ "$status" == 200 ]]; then
    access_token=$(jq -er '.accessToken' "$tmp/auth.json") || {
      printf 'Resposta de Universal Auth sem access token.\n' >&2
      exit 1
    }
    auth_mode="universal-auth"
  elif [[ -n "$runtime_token" ]]; then
    printf 'Universal Auth local retornou HTTP %s; usando INFISICAL_TOKEN existente como fallback.\n' "$status"
  else
    printf 'Universal Auth local rejeitado: HTTP %s\n' "$status" >&2
    exit 1
  fi
fi

# Se Universal Auth não foi usado, tenta o token de compatibilidade já presente
# no serviço MCP nativo.
if [[ -z "$access_token" && -n "$runtime_token" ]]; then
  access_token="$runtime_token"
  auth_mode="token"
fi

[[ -n "$access_token" && -n "$auth_mode" ]] || {
  printf 'Nenhuma autenticação Infisical utilizável foi encontrada em %s.\n' "$source_env" >&2
  printf 'Esperado: INFISICAL_CLIENT_ID + INFISICAL_CLIENT_SECRET, ou INFISICAL_TOKEN.\n' >&2
  exit 1
}

# O Bearer fica num arquivo 0600 para não aparecer na linha de comando do curl.
printf 'Authorization: Bearer %s\n' "$access_token" > "$tmp/auth-header"
chmod 0600 "$tmp/auth-header"

# Valida escopo e permissão real antes de tocar no Host Agent.
status=$(curl --silent --show-error   --max-time 10   --output "$tmp/secrets.json"   --write-out '%{http_code}'   --get   --header @"$tmp/auth-header"   --data-urlencode "workspaceId=$project_id"   --data-urlencode 'environment=prod'   --data-urlencode 'include_imports=false'   --data-urlencode 'secretPath=/orb'   "$local_api/api/v3/secrets/raw")

[[ "$status" == 200 ]] || {
  printf 'Leitura local de prod/orb rejeitada: HTTP %s\n' "$status" >&2
  exit 1
}

jq -e '
  .secrets |
  any(.secretKey == "ORB_GITHUB_APP_ID" and (.secretValue | length > 0))
' "$tmp/secrets.json" >/dev/null || {
  printf 'A credencial autenticou, mas não consegue ler prod/orb.\n' >&2
  exit 1
}

printf '✓ Autenticação Infisical validada em modo %s.\n' "$auth_mode"

# Mantém backup efêmero para rollback.
if [[ -e "$target_env" ]]; then
  cp --preserve=mode,ownership "$target_env" "$tmp/host-agent.env.backup"
fi

# Atualiza somente as chaves Infisical gerenciadas e remove o modo antigo.
# O arquivo é escrito em temporário 0600 e trocado atomicamente.
TARGET_ENV="$target_env" AUTH_MODE="$auth_mode" CLIENT_ID="$client_id" CLIENT_SECRET="$client_secret" RUNTIME_TOKEN="$runtime_token" LOCAL_API="$local_api" python3 <<'PY'
import os
from pathlib import Path
import tempfile

path = Path(os.environ["TARGET_ENV"])
auth_mode = os.environ["AUTH_MODE"]

managed = {
    "INFISICAL_API_URL",
    "INFISICAL_DOMAIN",
    "INFISICAL_CLIENT_ID",
    "INFISICAL_CLIENT_SECRET",
    "INFISICAL_TOKEN",
}

updates = {
    "INFISICAL_API_URL": os.environ["LOCAL_API"],
    "INFISICAL_DOMAIN": os.environ["LOCAL_API"],
}

if auth_mode == "universal-auth":
    updates["INFISICAL_CLIENT_ID"] = os.environ["CLIENT_ID"]
    updates["INFISICAL_CLIENT_SECRET"] = os.environ["CLIENT_SECRET"]
elif auth_mode == "token":
    updates["INFISICAL_TOKEN"] = os.environ["RUNTIME_TOKEN"]
else:
    raise SystemExit("invalid auth mode")

path.parent.mkdir(parents=True, exist_ok=True)

try:
    existing = path.read_text(encoding="utf-8").splitlines()
except FileNotFoundError:
    existing = []

result = []
for line in existing:
    key = line.split("=", 1)[0] if "=" in line else None
    if key not in managed:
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

# systemd --user precisa do runtime dir e do barramento do usuário rod.
rod_uid=$(id -u rod)

user_systemctl() {
  runuser -u rod -- env     HOME=/home/rod     XDG_RUNTIME_DIR="/run/user/$rod_uid"     DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$rod_uid/bus"     systemctl --user "$@"
}

rollback_host_env() {
  if [[ -e "$tmp/host-agent.env.backup" ]]; then
    cp "$tmp/host-agent.env.backup" "$target_env"
    chown rod:rod "$target_env"
    chmod 0600 "$target_env"
    user_systemctl restart orb-host-agent || true
  fi
}

if ! user_systemctl restart orb-host-agent; then
  printf 'Falha ao reiniciar orb-host-agent; restaurando configuração anterior.\n' >&2
  rollback_host_env
  exit 1
fi

# Exige confirmação do próprio Host Agent, inclusive do modo de autenticação.
healthy=0
for _ in $(seq 1 20); do
  if info=$(runuser -u rod -- env     HOME=/home/rod     /home/rod/.local/bin/orb-host-agent info 2>/dev/null); then
    if jq -e       --arg mode "$auth_mode"       '
        .infisical.machineIdentity.configured == true and
        .infisical.machineIdentity.authMode == $mode and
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
  printf 'Host Agent não validou a autenticação Infisical. Diagnóstico sanitizado:\n' >&2

  # Exibe somente metadados de autenticação. Nunca imprime token ou secret.
  if [[ -n "$last_info" ]]; then
    jq '{
      runtimeSha,
      infisical: {
        localApiUrl: .infisical.localApiUrl,
        localHealth: .infisical.localHealth,
        machineIdentity: .infisical.machineIdentity
      }
    }' <<< "$last_info" >&2 || true
  else
    printf 'Nenhuma resposta /info foi obtida após o restart.\n' >&2
  fi

  # Mostra apenas o estado da unidade para distinguir crash de auth inválida.
  user_systemctl status orb-host-agent --no-pager --lines=12 >&2 || true

  printf 'Fazendo rollback da configuração anterior.\n' >&2
  rollback_host_env
  exit 1
fi

printf '✓ Host Agent validou %s e leitura de prod/orb.\n' "$auth_mode"

# Quando o gh do usuário rod está autenticado, repara o mesmo modo nos dois
# environments. Os valores entram por stdin e não aparecem em argumentos.
if runuser -u rod -- env HOME=/home/rod gh auth status >/dev/null 2>&1; then
  for environment in infisical-bootstrap production; do
    if [[ "$auth_mode" == "universal-auth" ]]; then
      printf '%s' "$client_id" |
        runuser -u rod -- env HOME=/home/rod gh secret set           ORB_INFISICAL_CLIENT_ID           --repo rodkisten/orb           --env "$environment"

      printf '%s' "$client_secret" |
        runuser -u rod -- env HOME=/home/rod gh secret set           ORB_INFISICAL_CLIENT_SECRET           --repo rodkisten/orb           --env "$environment"
    else
      printf '%s' "$runtime_token" |
        runuser -u rod -- env HOME=/home/rod gh secret set           ORB_INFISICAL_TOKEN           --repo rodkisten/orb           --env "$environment"
    fi
  done

  printf '✓ Credencial %s sincronizada nos environments do GitHub.\n' "$auth_mode"
else
  printf '⚠ gh do usuário rod não está autenticado; Host Agent foi corrigido, mas GitHub Actions não foi sincronizado.\n' >&2
fi

# Remove referências dos secrets do ambiente do shell antes de sair.
unset client_id client_secret runtime_token access_token

printf '✓ Recovery concluído sem expor credenciais.\n'
