#!/usr/bin/env bash
set -euo pipefail
# Prepare an immutable candidate without changing the running service.
[[ $EUID == 0 && $# == 0 ]] || exit 1
root=/opt/orb-admin/source
bash /opt/orb-admin/bin/supervisor-preflight.sh
sha=$(git -C "$root" rev-parse HEAD)
[[ "$sha" =~ ^[a-f0-9]{40}$ ]] || exit 1
base=/opt/orb/runner-releases
node=/opt/orb/runtime/bin/node
install -d -o root -g root -m 0755 "$base"
[[ ! -L "$base" && "$(stat -c %u "$base")" == 0 ]] || exit 1
# Preserva candidates anteriores para diagnóstico, sem reutilizar conteúdo não validado.
candidate="$base/$sha"
if [[ -e "$candidate" || -L "$candidate" ]]; then
  [[ -d "$candidate" && ! -L "$candidate" && "$(stat -c %u "$candidate")" == 0 ]] || { echo "Unsafe candidate" >&2; exit 1; }
  active=$(realpath -e /opt/orb/runner-current) || exit 1
  [[ "$active" != "$candidate" ]] || { echo "Candidate is already active; refusing replacement" >&2; exit 1; }
  quarantine=$(mktemp -d "$base/.quarantine.$sha.XXXXXXXX")
  mv -T -- "$candidate" "$quarantine/release"
  echo "Inactive candidate preserved: $quarantine/release"
fi
stage=$(mktemp -d "$base/.stage.XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
install -d "$stage/packages/runner-core" "$stage/node_modules"
cp -R "$root/packages/runner-core/src" "$stage/packages/runner-core/src"
cp -R "$root/packages/file-intelligence" "$stage/packages/file-intelligence"
compiler=$(realpath "$root/apps/api/node_modules/typescript")
[[ "$compiler" == "$root/"* ]] || exit 1
"$node" -e 'const p=require(process.argv[1]); if(p.name!=="typescript" || p.version!=="5.9.3") process.exit(1)' "$compiler/package.json"
cp -RL "$compiler" "$stage/node_modules/typescript"
test -f "$stage/packages/runner-core/src/main.mjs"
while IFS= read -r -d '' file; do
  "$node" --check "$file"
done < <(find "$stage/packages/runner-core/src" -name '*.mjs' -type f -print0)
"$node" -e 'require(process.argv[1])' "$stage/node_modules/typescript"
printf '%s\n' "$sha" > "$stage/RELEASE_SHA"
chown -R root:root "$stage"
chmod -R a-w "$stage"
chmod -R a+rX "$stage"
chmod 0555 "$stage"
# Verify the actual service identity can traverse and load the candidate.
runuser -u orb-runner -- "$node" --check "$stage/packages/runner-core/src/main.mjs"
runuser -u orb-runner -- "$node" --input-type=module -e 'await import(process.argv[1])' "$stage/packages/runner-core/src/service.mjs"
mv -T "$stage" "$base/$sha"
trap - EXIT
echo "Candidate prepared: $base/$sha"
