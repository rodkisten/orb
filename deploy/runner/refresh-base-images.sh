#!/usr/bin/env bash

# ==============================================================================
# Sincroniza as imagens-base do Runner a partir de artefatos já publicados pelo
# CI. Nenhuma imagem é compilada na VPS durante a ativação.
# ==============================================================================

set -euo pipefail

[[ $EUID == 0 && $# == 0 ]] || {
  echo "Administrator only; no arguments" >&2
  exit 1
}

export PATH=/usr/sbin:/usr/bin:/sbin:/bin
umask 077

readonly root="/opt/orb-admin/source"
readonly env_file="/etc/orb-runner.env"
readonly runner_home="/var/lib/orb-runner"
readonly node="/opt/orb/runtime/bin/node"

[[ "$(realpath "${BASH_SOURCE[0]}")" == "$root/deploy/runner/refresh-base-images.sh" ]] || {
  echo "Run from the trusted administrative checkout" >&2
  exit 1
}

[[ -f "$env_file" && ! -L "$env_file" && "$(stat -c %u "$env_file")" == 0 ]] || {
  echo "Missing or unsafe runner environment" >&2
  exit 1
}

read_env_value() {
  local key="$1"

  "$node" - "$env_file" "$key" <<'NODE'
const fs = require("node:fs");
const [path, wanted] = process.argv.slice(2);

for (const raw of fs.readFileSync(path, "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;

  const normalized = line.startsWith("export ")
    ? line.slice(7).trimStart()
    : line;
  const index = normalized.indexOf("=");
  if (index <= 0) continue;
  if (normalized.slice(0, index).trim() !== wanted) continue;

  let value = normalized.slice(index + 1).trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  )
    value = value.slice(1, -1);

  process.stdout.write(value);
  process.exit(0);
}

process.exit(1);
NODE
}

registry=$(read_env_value ORB_RUNNER_REGISTRY)
docker_config=$(read_env_value ORB_RUNNER_DOCKER_CONFIG)
docker_host=$(read_env_value ORB_RUNNER_DOCKER_HOST)
release_sha=$(git -C "$root" rev-parse HEAD)

[[ "$release_sha" =~ ^[a-f0-9]{40}$ ]] || {
  echo "Administrative checkout is not pinned to a full SHA" >&2
  exit 1
}

for value in "$registry" "$docker_config" "$docker_host"; do
  [[ -n "$value" ]] || {
    echo "Runner image configuration is incomplete" >&2
    exit 1
  }
done

registry=${registry%/}

tmp=$(mktemp -d /opt/orb-admin/.runner-images.XXXXXXXX)
cp -a "$env_file" "$tmp/orb-runner.env.backup"
env_updated=false

cleanup() {
  local rc=$?

  if (( rc != 0 )) && [[ "$env_updated" == true ]]; then
    cp -a "$tmp/orb-runner.env.backup" "$env_file" || true
    chown root:root "$env_file" 2>/dev/null || true
    chmod 0600 "$env_file" 2>/dev/null || true
  fi

  rm -rf -- "$tmp"
  exit "$rc"
}
trap cleanup EXIT

runner_env=(
  "HOME=$runner_home"
  "PATH=/usr/sbin:/usr/bin:/sbin:/bin"
  "DOCKER_HOST=$docker_host"
  "DOCKER_CONFIG=$docker_config"
)

resolve_published_image() {
  local profile="$1"
  local image="$registry/orb-runner-base-$profile"
  local tag digest

  # Prefere a imagem da release exata. O alias prepared permite reutilizar uma
  # base já verificada quando apenas o runtime mudou.
  for tag in "$release_sha" prepared; do
    if digest=$(
      runuser -u orb-runner -- env         "${runner_env[@]}"         docker buildx imagetools inspect           "$image:$tag"           --format '{{.Manifest.Digest}}'           2>/dev/null
    ); then
      if [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]]; then
        printf '%s@%s\n' "$image" "$digest"
        return 0
      fi
    fi
  done

  echo "No published runner base found for $profile" >&2
  return 1
}

node_image=$(resolve_published_image node)
rust_image=$(resolve_published_image rust)
python_image=$(resolve_published_image python)

for image in "$node_image" "$rust_image" "$python_image"; do
  [[ "$image" =~ @sha256:[a-f0-9]{64}$ ]] || {
    echo "Resolved runner image is not digest pinned" >&2
    exit 1
  }

  runuser -u orb-runner -- env     "${runner_env[@]}"     docker pull "$image" >/dev/null

  runuser -u orb-runner -- env     "${runner_env[@]}"     docker run --rm       --network none       --read-only       --entrypoint git       "$image"       --version >/dev/null
done

RUNNER_ENV_FILE="$env_file" NODE_IMAGE="$node_image" RUST_IMAGE="$rust_image" PYTHON_IMAGE="$python_image" "$node" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const file = process.env.RUNNER_ENV_FILE;
const managed = new Set([
  "ORB_RUNNER_BASE_IMAGE",
  "ORB_RUNNER_NPM_IMAGE",
  "ORB_RUNNER_RUST_IMAGE",
  "ORB_RUNNER_PYTHON_IMAGE",
]);
const updates = new Map([
  ["ORB_RUNNER_BASE_IMAGE", process.env.NODE_IMAGE],
  ["ORB_RUNNER_NPM_IMAGE", process.env.NODE_IMAGE],
  ["ORB_RUNNER_RUST_IMAGE", process.env.RUST_IMAGE],
  ["ORB_RUNNER_PYTHON_IMAGE", process.env.PYTHON_IMAGE],
]);

const current = fs.readFileSync(file, "utf8").split(/\r?\n/);
const output = [];

for (const line of current) {
  if (!line) continue;
  const index = line.indexOf("=");
  const key = index > 0 ? line.slice(0, index) : null;
  if (!managed.has(key)) output.push(line);
}

for (const [key, value] of updates) output.push(key + "=" + value);

const temp = path.join(
  path.dirname(file),
  "." + path.basename(file) + ".images-" + process.pid,
);

fs.writeFileSync(temp, output.join("\n") + "\n", {
  mode: 0o600,
  flag: "wx",
});
fs.renameSync(temp, file);
fs.chmodSync(file, 0o600);
NODE

env_updated=true
chown root:root "$env_file"
chmod 0600 "$env_file"

echo "Runner base image digests synchronized from CI and Git-verified"
