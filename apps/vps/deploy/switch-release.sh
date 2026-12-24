#!/usr/bin/env bash
set -euo pipefail

# Publica releases distintos do checkout usado pelo runner e serializa a troca.
[[ $EUID -eq 0 ]] || exit 1
stage="$(realpath "${1:?stage required}")"
sha="${2:?sha required}"
[[ "$sha" =~ ^[a-f0-9]{40}$ && -f "$stage/.orb-release" && "$(cat "$stage/.orb-release")" == "$sha" ]] || exit 1
exec 9>/run/lock/orb-mcp-release.lock
flock -n 9
base=/opt/orb-mcp
install -d -m 0755 "$base" "$base/releases"
next="$base/releases/$sha"
temp="$(mktemp -d "$base/.release-XXXXXXXX")"
trap 'rm -rf -- "$temp"' EXIT
if [[ ! -d "$next" ]]; then
  mkdir "$temp/tree"
  cp -a "$stage/." "$temp/tree/"
  chown -hR root:root "$temp/tree"
  chmod -R a+rX,go-w "$temp/tree"
  mv -T "$temp/tree" "$next"
fi
[[ "$(cat "$next/.orb-release")" == "$sha" ]]
previous="$(readlink "$base/current" || true)"

# Troca o link de forma atômica, inclusive quando restaura o release anterior.
point_to() {
  ln -s "$1" "$temp/link"
  mv -Tf "$temp/link" "$base/current"
}

active=0
if systemctl is-active --quiet orb-mcp; then active=1; fi
if [[ "$previous" != "$next" ]]; then point_to "$next"; fi
if (( active )) && [[ "$previous" != "$next" ]]; then
  # Aguarda a escuta e exige o teste autenticado antes de aceitar a atualização.
  healthy=0
  if systemctl restart orb-mcp; then
    for attempt in {1..35}; do
      if curl -fsS --max-time 2 "http://127.0.0.1:${ORB_VPS_HEALTH_PORT:-8788}/health" >/dev/null 2>&1; then
        if bash "$next/vps/deploy/smoke.sh"; then healthy=1; fi
        break
      fi
      sleep 1
    done
  fi
  if ((!healthy)); then
    if [[ -n "$previous" ]]; then
      point_to "$previous"
      systemctl restart orb-mcp
    else
      systemctl stop orb-mcp
      unlink "$base/current"
    fi
    echo "MCP verification failed; rolled back" >&2
    exit 1
  fi
fi
echo "Release $sha installed at $next"
