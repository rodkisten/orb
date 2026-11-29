#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
: "${ORB_RUNNER_REGISTRY:?}" "${ORB_RUNNER_BUILDER:?}" "${NODE_BASE:?}" "${RUST_BASE:?}" "${PYTHON_BASE:?}" "${PNPM_VERSION:?}"
[[ "$PNPM_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
for base in "$NODE_BASE" "$RUST_BASE" "$PYTHON_BASE"; do
  [[ "$base" =~ @sha256:[a-f0-9]{64}$ ]] || { echo "Base image must be pinned" >&2; exit 1; }
done
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for profile in node rust python; do
  case "$profile" in node) base=$NODE_BASE;; rust) base=$RUST_BASE;; python) base=$PYTHON_BASE;; esac
  image="$ORB_RUNNER_REGISTRY/runner-base-$profile"
  args=(--build-arg "BASE_IMAGE=$base")
  if [[ "$profile" == node ]]; then args+=(--build-arg "PNPM_VERSION=$PNPM_VERSION"); fi
  docker buildx build --builder "$ORB_RUNNER_BUILDER" --platform linux/amd64 --file "images/$profile.Dockerfile" "${args[@]}" --tag "$image:prepared" --metadata-file "$tmp/$profile.json" --push "$tmp" >&2
  digest=$(docker buildx imagetools inspect "$image:prepared" --format '{{.Manifest.Digest}}')
  [[ "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] || { echo "Invalid published digest" >&2; exit 1; }
  case "$profile" in node) key=ORB_RUNNER_BASE_IMAGE;; rust) key=ORB_RUNNER_RUST_IMAGE;; python) key=ORB_RUNNER_PYTHON_IMAGE;; esac
  printf '%s=%s@%s\n' "$key" "$image" "$digest"
done
