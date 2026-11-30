#!/usr/bin/env bash
set -euo pipefail

# Prepara o release como usuário de deploy e instala a unidade validada como root.
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
bash "$source_dir/vps/deploy/update.sh" "${1:-$source_dir}"
sudo bash /opt/orb-mcp/current/vps/deploy/install.sh
