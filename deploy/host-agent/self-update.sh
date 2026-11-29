#!/usr/bin/env bash
set -euo pipefail

repo=/home/rod/code/orb
source_dir="$repo/packages/host-agent"
target=/opt/orb/packages/host-agent
next=/opt/orb/packages/host-agent.next

run_as_rod() {
  runuser -u rod -- "$@"
}

[[ -d "$source_dir/src" && -f "$source_dir/package.json" ]] || {
  echo "Host Agent source is missing" >&2
  exit 1
}

dirty=$(run_as_rod git -C "$repo" status --porcelain)
[[ -z "$dirty" ]] || {
  echo "Refusing self-update from a dirty checkout" >&2
  exit 1
}

head=$(run_as_rod git -C "$repo" rev-parse HEAD)
remote=$(run_as_rod git -C "$repo" rev-parse origin/main)
[[ "$head" == "$remote" ]] || {
  echo "Refusing self-update unless checkout matches origin/main" >&2
  exit 1
}

rm -rf "$next"
install -d -m 0755 "$next"
cp -R "$source_dir/src" "$next/"
cp "$source_dir/package.json" "$next/package.json"
chown -R root:root "$next"
chmod -R go-w "$next"

old="$target.old"
rm -rf "$old"
if [[ -d "$target" ]]; then mv "$target" "$old"; fi
mv "$next" "$target"
rm -rf "$old"

systemd-run   --quiet   --unit="orb-host-agent-restart-$(date +%s)"   --on-active=5s   /bin/systemctl restart orb-host-agent

echo "Host Agent code refreshed at $head; restart scheduled"
