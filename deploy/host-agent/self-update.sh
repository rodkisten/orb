#!/usr/bin/env bash
set -euo pipefail

repo="${ORB_HOST_REPOSITORY_DIR:-$HOME/code/orb}"
source_dir="$repo/packages/host-agent"
runtime_root="$HOME/.local/share/orb-host-agent/runtime"
helper_source="$repo/deploy/host-agent/self-update.sh"
helper_target="$HOME/.local/bin/orb-host-agent-refresh"
notify_source="$repo/deploy/host-agent/orb-host-notify.zsh"
notify_target="$HOME/.local/share/orb-host-agent/orb-host-notify.zsh"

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
trap 'rm -rf -- "$next"; rm -f -- "$runtime_root/.current-$"' EXIT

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

link="$runtime_root/.current-$$"
rm -f "$link"
ln -s "$release" "$link"
mv -Tf "$link" "$runtime_root/current"

helper_next="$helper_target.next-$$"
cp "$helper_source" "$helper_next"
chmod 0755 "$helper_next"
mv -f "$helper_next" "$helper_target"

notify_next="$notify_target.next-$$"
cp "$notify_source" "$notify_next"
chmod 0644 "$notify_next"
mv -f "$notify_next" "$notify_target"

systemd-run   --user   --quiet   --unit="orb-host-agent-restart-$(date +%s)"   --on-active=3s   /usr/bin/systemctl --user restart orb-host-agent

echo "Host Agent runtime switched to $head; user-service restart scheduled"
