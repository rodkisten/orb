#!/usr/bin/env bash
set -euo pipefail

# Instala um serviço dedicado sem modificar outros túneis.
# O token é lido silenciosamente do terminal e nunca entra no Git.
[[ $EUID -eq 0 ]] || { echo "Execute com sudo" >&2; exit 1; }
binary=$(command -v cloudflared) || { echo "Instale cloudflared primeiro" >&2; exit 1; }
# Confirma suporte ao arquivo de token antes de alterar o sistema.
"$binary" tunnel run --help | grep -- '--token-file' >/dev/null || { echo "Atualize cloudflared para suportar --token-file" >&2; exit 1; }
# Mantém as credenciais acessíveis apenas ao root.
install -d -m 0700 /etc/orb-host-tunnel
read -rs -p "Cloudflare tunnel token: " token </dev/tty
echo
[[ -n "$token" ]] || { echo "Token vazio" >&2; exit 1; }
umask 077
temp=$(mktemp /etc/orb-host-tunnel/.token-XXXXXXXX)
trap 'rm -f -- "$temp"' EXIT
printf '%s' "$token" > "$temp"
unset token
mv -Tf "$temp" /etc/orb-host-tunnel/token
# Usa uma unidade própria para não substituir cloudflared.service.
cat > /etc/systemd/system/orb-host-tunnel.service <<EOF
[Unit]
Description=Orb dedicated Host Agent tunnel
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=$binary tunnel --no-autoupdate run --token-file /etc/orb-host-tunnel/token
Restart=always
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
chmod 0644 /etc/systemd/system/orb-host-tunnel.service
# Ativa somente a unidade nova, inclusive após reboot.
systemctl daemon-reload
systemctl enable orb-host-tunnel.service
systemctl restart orb-host-tunnel.service
systemctl is-active orb-host-tunnel.service
echo "Confira o estado do túnel no Cloudflare antes de migrar DNS."
