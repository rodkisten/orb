#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
# Run as the development user, never as root.
[[ $EUID -ne 0 ]] || { echo "Run without sudo" >&2; exit 1; }
valid() { [[ -x "$1" ]] && "$1" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22 || (a===22 && b>=13) ? 0:1)' >/dev/null 2>&1; }
for candidate in /opt/orb-runtime/bin/node /usr/local/bin/node /usr/bin/node /run/current-system/sw/bin/node "$HOME"/.nix-profile/bin/node "$HOME"/.local/share/mise/installs/node/*/bin/node "$HOME"/.local/share/fnm/node-versions/*/installation/bin/node "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.local/share/vite-plus/*/node/*/bin/node; do
  if valid "$candidate" && [[ "$(basename "$(realpath "$candidate")")" != vp ]]; then
    printf '%s\n' "$(realpath "$candidate")"
    exit 0
  fi
done
candidate="$HOME/.local/share/vite-plus/bin/node"
if valid "$candidate"; then
  echo "Vite Plus fallback: development only; not suitable for isolated systemd" >&2
  "$candidate" -p 'process.execPath'
  exit 0
fi
echo "No compatible runtime found" >&2
exit 1
