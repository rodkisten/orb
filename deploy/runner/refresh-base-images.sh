#!/usr/bin/env bash

# ==============================================================================
# Publica as imagens-base confiáveis do Runner e atualiza seus digests.
#
# Esta operação roda apenas no checkout administrativo root-owned. O build em si
# usa o Docker rootless do usuário orb-runner e o Docker config já provisionado
# para o registry. Nenhuma credencial de GitHub é injetada nas imagens.
#
# Saída persistente:
#   /etc/orb-runner.env
#     ORB_RUNNER_BASE_IMAGE
#     ORB_RUNNER_NPM_IMAGE
#     ORB_RUNNER_RUST_IMAGE
#     ORB_RUNNER_PYTHON_IMAGE
# ==============================================================================

set -euo pipefail

# A troca dos digests protegidos é uma operação administrativa.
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

# Recusa execução fora do checkout confiável e exige o environment existente.
[[ "$(realpath "\${BASH_SOURCE[0]}")" == "$root/deploy/runner/refresh-base-images.sh" ]] || {
  echo "Run from the trusted administrative checkout" >&2
  exit 1
}
[[ -f "$env_file" && ! -L "$env_file" && "$(stat -c %u "$env_file")" == 0 ]] || {
  echo "Missing or unsafe runner environment" >&2
  exit 1
}

# Lê apenas chaves conhecidas do EnvironmentFile sem executá-lo com source.
read_env_value() {
  local key="$1"

  "$node" - "$env_file" "$key" <<'NODE'
const fs = require("node:fs");
const [path, wanted] = process.argv.slice(2);
for (const raw of fs.readFileSync(path, "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#")) continue;
  const normalized = line.startsWith("export ") ? line.slice(7).trimStart() : line;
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

builder=$(read_env_value ORB_RUNNER_BUILDER)
registry=$(read_env_value ORB_RUNNER_REGISTRY)
docker_config=$(read_env_value ORB_RUNNER_DOCKER_CONFIG)
docker_host=$(read_env_value ORB_RUNNER_DOCKER_HOST)

for value in "$builder" "$registry" "$docker_config" "$docker_host"; do
  [[ -n "$value" ]] || {
    echo "Runner image configuration is incomplete" >&2
    exit 1
  }
done

# A versão do pnpm vem do manifest confiável da própria release.
pnpm_version=$(
  "$node" -e '
    const p = require(process.argv[1]);
    const m = /^pnpm@(\d+\.\d+\.\d+)$/.exec(p.packageManager ?? "");
    if (!m) process.exit(1);
    process.stdout.write(m[1]);
  ' "$root/package.json"
)

# Os temporários administrativos ficam privados. O staging de build é separado
# porque o usuário rootless orb-runner não pode e não deve atravessar
# /opt/orb-admin (0700 root).
tmp=$(mktemp -d /opt/orb-admin/.runner-images.XXXXXXXX)
stage=$(mktemp -d /var/lib/orb-runner/.base-refresh.XXXXXXXX)
chown orb-runner:orb-runner "$stage"
chmod 0700 "$stage"
cp -a "$env_file" "$tmp/orb-runner.env.backup"
env_updated=false

# Expõe ao usuário rootless somente os scripts e Dockerfiles necessários para
# publicar as bases. O checkout administrativo completo continua inacessível.
install -d -o orb-runner -g orb-runner -m 0700 "$stage/images"
install -o root -g orb-runner -m 0550   "$root/deploy/runner/resolve-images.sh"   "$stage/resolve-images.sh"
install -o root -g orb-runner -m 0550   "$root/deploy/runner/publish-images.sh"   "$stage/publish-images.sh"
for profile in node rust python; do
  install -o root -g orb-runner -m 0440     "$root/deploy/runner/images/$profile.Dockerfile"     "$stage/images/$profile.Dockerfile"
done

cleanup() {
  local rc=$?

  # Se uma etapa falhar depois da troca atômica, restaura o env anterior.
  if (( rc != 0 )) && [[ "$env_updated" == true ]]; then
    cp -a "$tmp/orb-runner.env.backup" "$env_file" || true
    chown root:root "$env_file" 2>/dev/null || true
    chmod 0600 "$env_file" 2>/dev/null || true
  fi

  rm -rf -- "$tmp" "$stage"
  exit "$rc"
}
trap cleanup EXIT

# Executa Docker como o usuário dono do daemon rootless. Isso evita usar o
# Docker socket de produção/root por acidente.
runner_env=(
  "HOME=$runner_home"
  "PATH=/opt/orb/runtime/bin:/usr/sbin:/usr/bin:/sbin:/bin"
  "DOCKER_HOST=$docker_host"
  "DOCKER_CONFIG=$docker_config"
  "ORB_RUNNER_BUILDER=$builder"
  "ORB_RUNNER_REGISTRY=$registry"
  "PNPM_VERSION=$pnpm_version"
)

# Resolve as tags upstream para digests imutáveis antes do build.
runuser -u orb-runner -- env \
  "\${runner_env[@]}" \
  bash "$stage/resolve-images.sh" > "$tmp/upstream.env"

# Extrai somente o trio de referências gerado pelo script confiável.
node_base=$(grep '^NODE_BASE=' "$tmp/upstream.env" | cut -d= -f2-)
rust_base=$(grep '^RUST_BASE=' "$tmp/upstream.env" | cut -d= -f2-)
python_base=$(grep '^PYTHON_BASE=' "$tmp/upstream.env" | cut -d= -f2-)

for image in "$node_base" "$rust_base" "$python_base"; do
  [[ "$image" =~ @sha256:[a-f0-9]{64}$ ]] || {
    echo "Resolved upstream image is not digest pinned" >&2
    exit 1
  }
done

# Publica as três bases derivadas da release atual.
runuser -u orb-runner -- env \
  "\${runner_env[@]}" \
  "NODE_BASE=$node_base" \
  "RUST_BASE=$rust_base" \
  "PYTHON_BASE=$python_base" \
  bash "$stage/publish-images.sh" > "$tmp/published.env"

node_image=$(grep '^ORB_RUNNER_BASE_IMAGE=' "$tmp/published.env" | cut -d= -f2-)
rust_image=$(grep '^ORB_RUNNER_RUST_IMAGE=' "$tmp/published.env" | cut -d= -f2-)
python_image=$(grep '^ORB_RUNNER_PYTHON_IMAGE=' "$tmp/published.env" | cut -d= -f2-)

for image in "$node_image" "$rust_image" "$python_image"; do
  [[ "$image" =~ @sha256:[a-f0-9]{64}$ ]] || {
    echo "Published runner image is not digest pinned" >&2
    exit 1
  }
done

# Puxa os digests e prova Git dentro de cada base antes de alterar o env ativo.
for image in "$node_image" "$rust_image" "$python_image"; do
  runuser -u orb-runner -- env \
    "HOME=$runner_home" \
    "DOCKER_HOST=$docker_host" \
    "DOCKER_CONFIG=$docker_config" \
    docker pull "$image" >/dev/null

  runuser -u orb-runner -- env \
    "HOME=$runner_home" \
    "DOCKER_HOST=$docker_host" \
    "DOCKER_CONFIG=$docker_config" \
    docker run --rm \
      --network none \
      --read-only \
      --entrypoint git \
      "$image" \
      --version >/dev/null
done

# Atualiza somente os bindings de imagem gerenciados. npm acompanha Node para
# impedir que um digest antigo mantenha um runner sem Git.
RUNNER_ENV_FILE="$env_file" \
NODE_IMAGE="$node_image" \
RUST_IMAGE="$rust_image" \
PYTHON_IMAGE="$python_image" \
"$node" <<'NODE'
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
fs.writeFileSync(temp, output.join("\n") + "\n", { mode: 0o600, flag: "wx" });
fs.renameSync(temp, file);
fs.chmodSync(file, 0o600);
NODE

env_updated=true
chown root:root "$env_file"
chmod 0600 "$env_file"

echo "Runner base images refreshed and Git-verified"
