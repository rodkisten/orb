#!/bin/sh

# Interrompe a inicialização caso um comando falhe ou variável obrigatória não exista.
set -eu

# Exige a senha VNC provisionada fora do repositório.
if [ ! -f /run/secrets/vnc.pass ] || [ ! -r /run/secrets/vnc.pass ]; then
  echo "ORBrowser: crie secrets/vnc.pass e autorize leitura para UID 10001." >&2
  exit 1
fi

# Evita que uma senha de exemplo ou arquivo vazio habilite o acesso remoto.
if [ ! -s /run/secrets/vnc.pass ]; then
  echo "ORBrowser: arquivo VNC vazio." >&2
  exit 1
fi

# Verifica o arquivo no HOME do usuário não privilegiado antes de iniciar os processos.
# Isso torna erros de permissões explícitos em vez de provocar reinícios silenciosos.
if [ ! -r /home/browser/orbrowser.conf ]; then
  echo "ORBrowser: supervisord.conf não pode ser lido pelo UID 10001." >&2
  exit 1
fi

# Preserva o sandbox do Google Chrome. Nunca utiliza --no-sandbox.
exec /usr/bin/supervisord -n -c /home/browser/orbrowser.conf
