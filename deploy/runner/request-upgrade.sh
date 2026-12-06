#!/usr/bin/env bash
set -euo pipefail
# Solicitação sem privilégios: não executa a atualização.
[[ $# == 0 && $EUID != 0 ]] || { echo "Run as an unprivileged requester without arguments" >&2; exit 1; }
umask 077
# O arquivo é apenas um aviso; nunca é interpretado como código pelo administrador.
directory="${XDG_STATE_HOME:-$HOME/.local/state}/orb"
mkdir -p "$directory"
temp=$(mktemp "$directory/.runner-request-XXXXXXXX")
printf 'runner-upgrade requested %s\n' "$(date -u +%FT%TZ)" > "$temp"
mv -Tf "$temp" "$directory/runner-upgrade.request"
printf 'Request recorded: %s\n' "$directory/runner-upgrade.request"
