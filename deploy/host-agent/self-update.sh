#!/usr/bin/env bash
set -euo pipefail

repo="${ORB_HOST_REPOSITORY_DIR:-$HOME/code/orb}"
runtime_root="$HOME/.local/share/orb-host-agent/runtime"
helper_source="$repo/deploy/host-agent/self-update.sh"
helper_target="$HOME/.local/bin/orb-host-agent-refresh"
notify_source="$repo/deploy/host-agent/orb-host-notify.zsh"
notify_target="$HOME/.local/share/orb-host-agent/orb-host-notify.zsh"

# Identifica a solicitação; chamadas manuais recebem UUID próprio.
update_id="${ORB_HOST_UPDATE_ID:-}"
# Sem ID, preserva compatibilidade com helpers antigos; a API usa timestamp.
[[ -z "$update_id" || "$update_id" =~ ^[a-f0-9-]{36}$ ]] || { echo "Invalid update ID" >&2; exit 1; }

# Executa a atualização em uma unidade independente do agente e do SSH.
# Usamos um serviço transitório imediato, em vez de um timer transitório. O sleep
# acontece dentro da nova unidade, então ela já pertence a outro cgroup antes de
# reiniciar orb-host-agent e não é morta junto com o processo que a agendou.
if [[ ${1:-} != --apply ]]; then
  unit="orb-host-update-$(date +%s)-$$"
  mkdir -p -m 0700 "$runtime_root"
  scheduled_helper=$(mktemp "$runtime_root/.scheduled-update-XXXXXXXX")
  cp -- "${BASH_SOURCE[0]}" "$scheduled_helper"
  chmod 0700 "$scheduled_helper"

  if ! systemd-run --user --quiet --collect --expand-environment=no --unit="$unit" \
    --setenv="ORB_HOST_REPOSITORY_DIR=$repo" \
    --setenv="ORB_HOST_UPDATE_ID=$update_id" \
    /usr/bin/bash -c '
      scheduled_file="$1"
      cleanup() { rm -f -- "$scheduled_file"; }
      trap cleanup EXIT
      sleep 2
      /usr/bin/bash "$1" --apply
    ' _ "$scheduled_helper"; then
    rm -f -- "$scheduled_helper"
    exit 1
  fi
  echo "Host Agent update scheduled: $unit"
  exit 0
fi


mkdir -p "$runtime_root" "$HOME/.local/bin" "$HOME/.local/share/orb-host-agent"
# Serializa atualizações concorrentes.
exec 9>"$runtime_root/.update.lock"
flock -n 9 || { echo "Another self-update is running" >&2; exit 1; }


# Atualiza somente main limpa, sem reset destrutivo.
[[ "$(git -C "$repo" symbolic-ref --short HEAD)" == main ]] || { echo "Expected main branch" >&2; exit 1; }
dirty=$(git -C "$repo" status --porcelain --untracked-files=no)
[[ -z "$dirty" ]] || {
  echo "Refusing self-update from a dirty checkout" >&2
  exit 1
}

git -C "$repo" fetch origin main
git -C "$repo" merge --ff-only --no-overwrite-ignore origin/main
head=$(git -C "$repo" rev-parse HEAD)
remote=$(git -C "$repo" rev-parse origin/main)
[[ "$head" == "$remote" ]] || {
  echo "Refusing self-update unless checkout matches origin/main" >&2
  exit 1
}

# Resolve the synchronized immutable Git tree.
layouts=()
for candidate in apps/host-agent packages/host-agent; do
  if git -C "$repo" cat-file -e "$head:$candidate/src/service.mjs" 2>/dev/null &&
    git -C "$repo" cat-file -e "$head:$candidate/src/main.mjs" 2>/dev/null &&
    git -C "$repo" cat-file -e "$head:$candidate/package.json" 2>/dev/null; then
    layouts+=("$candidate")
  fi
done

[[ ${#layouts[@]} -eq 1 ]] || {
  echo "Host Agent source is missing or ambiguous" >&2
  exit 1
}

source_path="${layouts[0]}"
echo "Host Agent source layout: $source_path"

release="$runtime_root/$head"
next="$runtime_root/.next-$head-$$"
# Limpa somente os temporários desta execução.
trap 'rm -rf -- "$next"; rm -f -- "${link:-$next.link}"' EXIT

# Preserva releases existentes e publica sem aninhar diretórios.
if [[ ! -e "$release" && ! -L "$release" ]]; then
  mkdir -m 0700 "$next"
  git -C "$repo" archive "$head" "$source_path/src" "$source_path/package.json" | tar -xf - -C "$next" --strip-components=2
  /opt/orb/runtime/bin/node --input-type=module -e 'await import(process.argv[1])' "$next/src/service.mjs"
  chmod -R u=rwX,go= "$next"
  mv -T "$next" "$release"
fi

# Recusa releases incompletas.
[[ ! -L "$release" && -f "$release/src/main.mjs" && -f "$release/package.json" ]] || {
  echo "Invalid existing runtime release" >&2
  exit 1
}

# Registra o destino anterior e mantém o lock até concluir o restart.
/opt/orb/runtime/bin/node --input-type=module -e 'await import(process.argv[1])' "$release/src/service.mjs"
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
  printf '%s %s %s %s\n' "$1" "$head" "$(date -u +%FT%TZ)" "$update_id" > "$temp"
  mv -Tf "$temp" "$state/self-update.status"
}

# Troca o symlink sem deixar current ausente.
switch_release() {
  rm -f -- "$link"
  ln -s "$1" "$link"
  mv -Tf "$link" "$runtime_root/current"
}

# Confirma o SHA servido; no rollback legado, aceita API sem runtimeSha.
healthy() {
  local expected="$1" legacy="${2:-false}" attempt response
  for ((attempt=0; attempt<30; attempt++)); do
    if systemctl --user is-active --quiet orb-host-agent &&
      response=$(timeout 3 "$HOME/.local/bin/orb-host-agent" info 2>/dev/null) &&
      printf '%s' "$response" | /opt/orb/runtime/bin/node -e '
        const fs = require("node:fs");
        const info = JSON.parse(fs.readFileSync(0, "utf8"));
        const [expected, legacy] = process.argv.slice(1);
        process.exit(info.runtimeSha === expected ||
          (legacy === "true" && info.runtimeSha == null) ? 0 : 1);
      ' "$expected" "$legacy"; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Notifica o hook precmd existente sem expor tokens ou logs.
notify() {
  /opt/orb/runtime/bin/node -e '
    const fs = require("node:fs");
    fs.appendFileSync(process.argv[1], JSON.stringify({message: process.argv[2]}) + "\n", {mode: 0o600});
  ' "$state/notifications.ndjson" "$1" || true
}

record applying
switch_release "$release"
if ! systemctl --user restart orb-host-agent || ! healthy "$head"; then
  switch_release "$previous"
  if systemctl --user restart orb-host-agent && healthy "${previous##*/}" true; then
    record rolled_back
    notify "🪐 Orb: update failed; previous release restored."
  else
    record rollback_failed
    notify "🪐 Orb: rollback failed; manual intervention required."
  fi
  exit 1
fi
record healthy
notify "🪐 Orb: runtime $head healthy."

# Atualiza os auxiliares somente após validar o novo runtime.
helper_next="$helper_target.next-$$"
cp "$helper_source" "$helper_next"
chmod 0755 "$helper_next"
mv -f "$helper_next" "$helper_target"

notify_next="$notify_target.next-$$"
cp "$notify_source" "$notify_next"
chmod 0644 "$notify_next"
mv -f "$notify_next" "$notify_target"

# Retém as cinco releases mais recentes, além da ativa e da anterior.
# A limpeza roda sob o lock e ignora links e nomes que não sejam SHAs.
if ! /opt/orb/runtime/bin/node "$repo/deploy/host-agent/prune-releases.mjs" "$runtime_root" "$release" "$previous"; then
  echo "Release retention failed; runtime remains healthy" >&2
fi

echo "Host Agent runtime healthy: $head"
