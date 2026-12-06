# Orb Host Agent terminal notifications.
typeset -g ORB_HOST_NOTIFICATION_FILE="${ORB_HOST_NOTIFICATION_FILE:-$HOME/.local/state/orb-host-agent/notifications.ndjson}"

_orb_host_notifications_precmd() {
  [[ -s "$ORB_HOST_NOTIFICATION_FILE" ]] || return 0
  local tmp="${ORB_HOST_NOTIFICATION_FILE}.$$"
  mv "$ORB_HOST_NOTIFICATION_FILE" "$tmp" 2>/dev/null || return 0
  /opt/orb/runtime/bin/node - "$tmp" <<'NODE'
const fs = require("node:fs");
for (const line of fs.readFileSync(process.argv[2], "utf8").split("\n")) {
  if (!line) continue;
  try { process.stdout.write("\n" + JSON.parse(line).message + "\n"); } catch {}
}
NODE
  rm -f "$tmp"
}

autoload -Uz add-zsh-hook
add-zsh-hook precmd _orb_host_notifications_precmd
