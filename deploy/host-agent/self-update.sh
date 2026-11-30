#!/usr/bin/env bash
set -euo pipefail

repo="${ORB_HOST_REPOSITORY_DIR:-$HOME/code/orb}"
source_dir="$repo/packages/host-agent"
runtime_root="$HOME/.local/share/orb-host-agent/runtime"
helper_source="$repo/deploy/host-agent/self-update.sh"
helper_target="$HOME/.local/bin/orb-host-agent-refresh"
notify_source="$repo/deploy/host-agent/orb-host-notify.zsh"
notify_target="$HOME/.local/share/orb-host-agent/orb-host-notify.zsh"

# Executa a atualização em uma unidade independente do agente e do SSH.
if [[ ${1:-} != --apply ]]; then
  unit="orb-host-update-$(date +%s)-$$"
  systemd-run --user --quiet --unit="$unit" --on-active=3s \
    --setenv="ORB_HOST_REPOSITORY_DIR=$repo" /usr/bin/bash "$helper_source" --apply
  echo "Host Agent update scheduled: $unit"
  exit 0
fi

[[ -d "$source_dir/src" && -f "$source_dir/package.json" ]] || {
  echo "Host Agent source is missing" >&2
  exit 1
}

dirty=$(git -C "$repo" status --porcelain)
[[ -z "$dirty" ]] || {
  echo "Refusing self-update from a dirty checkout" >&2
  exit 1
}

head=$(git -C "$repo" rev-parse HEAD)
remote=$(git -C "$repo" rev-parse origin/main)
[[ "$head" == "$remote" ]] || {
  echo "Refusing self-update unless checkout matches origin/main" >&2
  exit 1
}

release="$runtime_root/$head"
next="$runtime_root/.next-$head-$$"
mkdir -p "$runtime_root" "$HOME/.local/bin" "$HOME/.local/share/orb-host-agent"
# Serializa atualizações concorrentes.
exec 9>"$runtime_root/.update.lock"
flock -n 9 || { echo "Another self-update is running" >&2; exit 1; }

# Limpa somente os temporários desta execução.
trap 'rm -rf -- "$next"; rm -f -- "${link:-$next.link}"' EXIT

# Preserva releases existentes e publica sem aninhar diretórios.
if [[ ! -e "$release" && ! -L "$release" ]]; then
  mkdir -m 0700 "$next"
  cp -R "$source_dir/src" "$next/"
  cp "$source_dir/package.json" "$next/package.json"
  chmod -R u=rwX,go= "$next"
  mv -T "$next" "$release"
fi

# Recusa releases incompletas.
[[ ! -L "$release" && -f "$release/src/main.mjs" && -f "$release/package.json" ]] || {
  echo "Invalid existing runtime release" >&2
  exit 1
}

# Registra o destino anterior e mantém o lock até concluir o restart.
previous=$(readlink -f "$runtime_root/current")
[[ -d "$previous" && "$previous" == "$runtime_root/"* ]] || {
  echo "No valid rollback release" >&2
  exit 1
}
link="$runtime_root/.current-$$"
state="${ORB_HOST_STATE:-$HOME/.local/state/orb-host-agent}"
mkdir -p -m 0700 "$state"

# Persiste o resultado sem expor credenciais.
record() {
  local temp
  temp=$(mktemp "$state/.update-XXXXXXXX")
  printf '%s %s %s\n' "$1" "$head" "$(date -u +%FT%TZ)" > "$temp"
  mv -Tf "$temp" "$state/self-update.status"
}

# Troca o symlink sem deixar current ausente.
switch_release() {
  rm -f -- "$link"
  ln -s "$1" "$link"
  mv -Tf "$link" "$runtime_root/current"
}

# Consulta a API autenticada através do cliente local existente.
healthy() {
  local attempt
  for ((attempt=0; attempt<30; attempt++)); do
    if systemctl --user is-active --quiet orb-host-agent &&
      timeout 3 "$HOME/.local/bin/orb-host-agent" info >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
  done
  return 1
}

record applying
switch_release "$release"
if ! systemctl --user restart orb-host-agent || ! healthy; then
  switch_release "$previous"
  if systemctl --user restart orb-host-agent && healthy; then
    record rolled_back
  else
    record rollback_failed
  fi
  exit 1
fi
record healthy

# Atualiza os auxiliares somente após validar o novo runtime.
helper_next="$helper_target.next-$$"
cp "$helper_source" "$helper_next"
chmod 0755 "$helper_next"
mv -f "$helper_next" "$helper_target"

notify_next="$notify_target.next-$$"
cp "$notify_source" "$notify_next"
chmod 0644 "$notify_next"
mv -f "$notify_next" "$notify_target"

echo "Host Agent runtime healthy: $head"
