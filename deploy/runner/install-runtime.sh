#!/usr/bin/env bash
set -euo pipefail
[[ $EUID == 0 ]] || { echo "Run with sudo" >&2; exit 1; }
version="${1:-24.22.3}"
[[ "$version" =~ ^24\.[0-9]+\.[0-9]+$ ]] || exit 1
[[ "$(uname -m)" == x86_64 ]] || exit 1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
archive="node-v$version-linux-x64.tar.xz"
url="https://nodejs.org/dist/v$version"
curl -fsSLO "$url/$archive"
curl -fsSLO "$url/SHASUMS256.txt"
grep -F "  $archive" SHASUMS256.txt | sha256sum -c -
tar -xJf "$archive"
install -d -m 0755 /opt/orb/runtime/bin
install -m 0755 "node-v$version-linux-x64/bin/node" /opt/orb/runtime/bin/node
/opt/orb/runtime/bin/node --input-type=module -e 'import { DatabaseSync } from "node:sqlite"; new DatabaseSync(":memory:").close(); console.log(process.version)'
