#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }

root=$(cd "$(dirname "$0")/../.." && pwd)
node=/opt/orb/runtime/bin/node
user=rod
group=rod
home=/home/rod
uid=$(id -u "$user")
runtime="$home/.local/share/orb-host-agent/runtime"
config_dir="$home/.config/orb-host-agent"
user_unit_dir="$home/.config/systemd/user"

id "$user" >/dev/null 2>&1 || { echo "User $user is required" >&2; exit 1; }
test -x "$node"
"$node" --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close()'

loginctl enable-linger "$user"
systemctl start "user@$uid.service"

systemctl stop orb-host-agent 2>/dev/null || true
systemctl disable orb-host-agent 2>/dev/null || true
rm -f /etc/systemd/system/orb-host-agent.service
systemctl daemon-reload

install -d -m 0700 -o "$user" -g "$group"   "$home/.local/share/orb-host-agent"   "$home/.local/state/orb-host-agent"   "$runtime"   "$config_dir"
install -d -m 0755 -o "$user" -g "$group"   "$home/.local/bin"   "$home/.config/systemd"   "$user_unit_dir"

sha=$(runuser -u "$user" -- git -C "$root" rev-parse HEAD)
release="$runtime/$sha"
# Usa o mesmo lock do self-update e publica como o usuário do agente.
runuser -u "$user" -- bash -s -- "$root" "$runtime" "$sha" <<'RELEASE'
set -euo pipefail
root=$1
runtime=$2
sha=$3
release="$runtime/$sha"

# Impede concorrência durante a publicação.
exec 9>"$runtime/.update.lock"
flock -n 9 || { echo "Another update is running" >&2; exit 1; }

# Cria temporários exclusivos e remove-os mesmo em caso de erro.
stage=$(mktemp -d "$runtime/.install-XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT

# Nunca modifica uma release já publicada.
if [[ ! -e "$release" && ! -L "$release" ]]; then
  mkdir -m 0700 "$stage/release"
  cp -R "$root/packages/host-agent/src" "$stage/release/"
  cp "$root/packages/host-agent/package.json" "$stage/release/package.json"
  /opt/orb/runtime/bin/node --input-type=module -e 'await import(process.argv[1])' "$stage/release/src/service.mjs"
  chmod -R u=rwX,go= "$stage/release"
  mv -T "$stage/release" "$release"
fi

# Valida a estrutura antes de trocar o ponteiro atomicamente.
[[ ! -L "$release" && -f "$release/src/main.mjs" && -f "$release/package.json" ]] || {
  echo "Invalid runtime release" >&2
  exit 1
}
/opt/orb/runtime/bin/node --input-type=module -e 'await import(process.argv[1])' "$release/src/service.mjs"
ln -s "$release" "$stage/current"
mv -Tf "$stage/current" "$runtime/current"
RELEASE

install -m 0755 -o "$user" -g "$group"   "$root/deploy/host-agent/control.sh"   "$home/.local/bin/orb-host-agent"
install -m 0755 -o "$user" -g "$group"   "$root/deploy/host-agent/self-update.sh"   "$home/.local/bin/orb-host-agent-refresh"
install -m 0644 -o "$user" -g "$group"   "$root/deploy/host-agent/orb-host-notify.zsh"   "$home/.local/share/orb-host-agent/orb-host-notify.zsh"
install -m 0644 -o "$user" -g "$group"   "$root/deploy/host-agent/orb-host-agent.service"   "$user_unit_dir/orb-host-agent.service"

env_target="$config_dir/env"
if [[ ! -e "$env_target" ]]; then
  if [[ -r /etc/orb-host-agent.env ]]; then
    cp /etc/orb-host-agent.env "$env_target"
    sed -i       's#^ORB_HOST_PROJECTS=.*#ORB_HOST_PROJECTS=/home/rod/.config/orb-host-agent/projects.json#'       "$env_target"
  else
    token=$("$node" -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
    sed "s/^ORB_HOST_TOKEN=$/ORB_HOST_TOKEN=$token/"       "$root/deploy/host-agent/host-agent.env.example" > "$env_target"
  fi
fi
chown "$user:$group" "$env_target"
chmod 0600 "$env_target"

projects_target="$config_dir/projects.json"
if [[ ! -e "$projects_target" ]]; then
  if [[ -r /etc/orb-host-agent.projects.json ]]; then
    cp /etc/orb-host-agent.projects.json "$projects_target"
  else
    cp "$root/deploy/host-agent/projects.example.json" "$projects_target"
  fi
fi
chown "$user:$group" "$projects_target"
chmod 0600 "$projects_target"

hook='[[ -r "$HOME/.local/share/orb-host-agent/orb-host-notify.zsh" ]] && source "$HOME/.local/share/orb-host-agent/orb-host-notify.zsh"'
touch "$home/.zshrc"
if ! grep -Fqx "$hook" "$home/.zshrc"; then
  printf '\n%s\n' "$hook" >> "$home/.zshrc"
fi
chown "$user:$group" "$home/.zshrc"

rm -f /usr/local/sbin/orb-host-agent-refresh
rm -f /etc/sudoers.d/orb-host-agent-refresh

user_systemctl() {
  runuser -u "$user" -- env     XDG_RUNTIME_DIR="/run/user/$uid"     DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$uid/bus"     systemctl --user "$@"
}

user_systemctl daemon-reload
user_systemctl enable orb-host-agent >/dev/null
user_systemctl restart orb-host-agent
