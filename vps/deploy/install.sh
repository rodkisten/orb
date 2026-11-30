#!/usr/bin/env bash
set -euo pipefail

# Instala a conta e a unidade; a ativação vem depois de configurar o Infisical.
[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
[[ "$source_dir" =~ ^/opt/orb-mcp/releases/[a-f0-9]{40}$ ]] || { echo "Publish a trusted release under /opt/orb-mcp first"; exit 1; }
export PATH="/opt/orb-mcp-runtime/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/bin"
command -v node >/dev/null || { echo "Node missing from system PATH; install a trusted system runtime under /opt/orb-mcp-runtime/bin" >&2; exit 1; }
command -v git >/dev/null
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22 || (a===22 && b<13)) process.exit(1)'
if ! id orb-mcp >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /var/lib/orb-mcp --shell /usr/sbin/nologin orb-mcp
fi
install -d -o orb-mcp -g orb-mcp -m 0700 /var/lib/orb-mcp
if [[ ! -e /etc/orb-mcp.env ]]; then
  (umask 077; set -o noclobber; printf '%s\n' 'ORB_VPS_PORT=8788' 'ORB_CI_REPOSITORIES=' > /etc/orb-mcp.env)
fi
chown root:root /etc/orb-mcp.env
chmod 0600 /etc/orb-mcp.env
runuser -u orb-mcp -- env PATH="$PATH" node -v
# Valida a unidade com o Node e o release já instalados.
systemd-analyze verify "$source_dir/vps/deploy/orb-mcp.service"
install -m 0644 "$source_dir/vps/deploy/orb-mcp.service" /etc/systemd/system/orb-mcp.service
systemctl daemon-reload
echo "Installed unit; not enabled or started."
echo "Provision credentials and verify runtime access before activation."
