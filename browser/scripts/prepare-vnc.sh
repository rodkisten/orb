#!/usr/bin/env bash

# Falha em erros, variáveis ausentes e pipelines incompletos.
set -euo pipefail

# Localiza os arquivos do ORBrowser, independentemente do diretório atual.
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

# Garante que apenas o proprietário possa acessar o diretório secreto.
install -d -m 0700 "$ROOT/secrets"

# Solicita a senha diretamente no terminal, sem incluí-la no comando ou logs.
if [[ ! -t 0 ]]; then
  printf 'Execute este script em um terminal interativo.\n' >&2
  exit 1
fi

# Gera o formato de senha esperado pelo x11vnc; restringe a leitura ao usuário do container.
x11vnc -storepasswd "$ROOT/secrets/vnc.pass"
chmod 0600 "$ROOT/secrets/vnc.pass"

# Em hosts com Docker rootful, configure a permissão necessária para UID 10001
# via ACL restrita; nunca utilize chmod 0644 neste arquivo.
printf 'Senha VNC criada. Verifique acesso do UID 10001 ao arquivo antes do deploy.\n'
