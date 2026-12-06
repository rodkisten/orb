#!/usr/bin/env bash
set -euo pipefail

# Verifica a infraestrutura administrativa sem alterar serviços ou permissões.
[[ $EUID == 0 ]] || { echo "Run as administrator" >&2; exit 1; }

# O checkout administrativo deve ser separado do checkout do Host Agent.
root=/opt/orb-admin/source

# Recusa links simbólicos e diretórios modificáveis por usuários comuns.
for directory in /opt /opt/orb-admin "$root"; do
  [[ -d "$directory" && ! -L "$directory" ]] || {
    echo "Missing or unsafe directory: $directory" >&2
    exit 1
  }
  [[ "$(stat -c %u "$directory")" == 0 ]] || {
    echo "Directory must be root-owned: $directory" >&2
    exit 1
  }
  mode=$(stat -c %a "$directory")
  (( (8#$mode & 022) == 0 )) || {
    echo "Directory is writable by group or others: $directory" >&2
    exit 1
  }
done

# Detecta arquivos e diretórios inseguros no checkout administrativo.
unsafe=$(find "$root" \( ! -uid 0 -o \( ! -type l -perm /022 \) \) -print -quit)
[[ -z "$unsafe" ]] || { echo "Unsafe checkout entry: $unsafe" >&2; exit 1; }

# Confirma origem e estado do checkout; não baixa nem executa código.
remote=$(git -C "$root" remote get-url origin)
[[ "$remote" == https://github.com/rodkisten/orb.git ]] || {
  echo "Unexpected repository origin" >&2
  exit 1
}
[[ "$(git -C "$root" symbolic-ref --short HEAD)" == main ]] || {
  echo "Expected main branch" >&2
  exit 1
}
[[ -z "$(git -C "$root" status --porcelain)" ]] || {
  echo "Administrative checkout is dirty" >&2
  exit 1
}
printf 'Administrative checkout: %s\n' "$(git -C "$root" rev-parse HEAD)"
systemctl is-active orb-runner || true
echo "Preflight passed; no changes made"
