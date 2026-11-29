#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }

root=$(cd "$(dirname "$0")/../.." && pwd)
node=/opt/orb/runtime/bin/node
user=rod
group=rod

id "$user" >/dev/null 2>&1 || { echo "User $user is required" >&2; exit 1; }
test -x "$node"
"$node" --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close()'

install -d -m 0755 /opt/orb/packages/host-agent /opt/orb/bin /opt/orb/share
rm -rf /opt/orb/packages/host-agent/src
cp -R "$root/packages/host-agent/src" /opt/orb/packages/host-agent/
cp "$root/packages/host-agent/package.json" /opt/orb/packages/host-agent/package.json
install -m 0755 "$root/deploy/host-agent/control.sh" /opt/orb/bin/orb-host-agent
install -m 0644 "$root/deploy/host-agent/orb-host-agent.service" /etc/systemd/system/orb-host-agent.service
install -m 0644 "$root/deploy/host-agent/orb-host-notify.zsh" /opt/orb/share/orb-host-notify.zsh
install -m 0755 "$root/deploy/host-agent/self-update.sh" /usr/local/sbin/orb-host-agent-refresh
install -m 0440 "$root/deploy/host-agent/orb-host-agent.sudoers" /etc/sudoers.d/orb-host-agent-refresh
visudo -cf /etc/sudoers.d/orb-host-agent-refresh >/dev/null

if [[ ! -e /etc/orb-host-agent.env ]]; then
  token=$("$node" -e 'console.log(require("node:crypto").randomBytes(32).toString("hex"))')
  install -m 0600 /dev/null /etc/orb-host-agent.env
  sed "s/^ORB_HOST_TOKEN=$/ORB_HOST_TOKEN=$token/"     "$root/deploy/host-agent/host-agent.env.example" > /etc/orb-host-agent.env
  chmod 0600 /etc/orb-host-agent.env
fi

if [[ ! -e /etc/orb-host-agent.projects.json ]]; then
  install -m 0640 -o root -g "$group"     "$root/deploy/host-agent/projects.example.json"     /etc/orb-host-agent.projects.json
fi

install -d -m 0700 -o "$user" -g "$group"   /home/rod/.local/share/orb-host-agent   /home/rod/.local/state/orb-host-agent

hook='[[ -r /opt/orb/share/orb-host-notify.zsh ]] && source /opt/orb/share/orb-host-notify.zsh'
touch /home/rod/.zshrc
if ! grep -Fqx "$hook" /home/rod/.zshrc; then printf '\n%s\n' "$hook" >> /home/rod/.zshrc; fi
chown "$user:$group" /home/rod/.zshrc

chown -R root:root /opt/orb/packages/host-agent /opt/orb/bin/orb-host-agent /opt/orb/share/orb-host-notify.zsh
chmod -R go-w /opt/orb/packages/host-agent /opt/orb/bin/orb-host-agent /opt/orb/share/orb-host-notify.zsh
systemctl daemon-reload
