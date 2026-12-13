#!/bin/sh

# Falha quando algum comando essencial apresentar erro.
set -eu

# Evita que o Supervisor passe argumentos ou modos de execução não previstos.
case "${1:-}" in
  desktop|vnc|chrome)
    ;;
  *)
    printf '%s\n' "ORBrowser: ação de inicialização inválida." >&2
    exit 64
    ;;
esac

# Só inicia processos gráficos quando o servidor Xvfb estiver respondendo.
# O Supervisor reinicia este script se ocorrer alguma falha transitória.
until xdpyinfo -display "${DISPLAY:-:99}" >/dev/null 2>&1; do
  sleep 1
done

# Cada processo substitui o shell com exec, permitindo sinais de parada limpos.
case "$1" in
  desktop)
    exec dbus-run-session -- openbox
    ;;
  vnc)
    # O servidor VNC atende exclusivamente na interface interna do container.
    exec x11vnc -display "${DISPLAY:-:99}" -localhost -rfbport 5901 \
      -rfbauth /run/secrets/vnc.pass -forever -shared
    ;;
  chrome)
    # Não desabilita o sandbox do Chrome; o perfil permanece no volume privado.
    start_url=about:blank
    if [ "${ORB_PRISMA:-0}" = 1 ]; then
      start_url=https://x.com/home
      # ScriptCat is provisioned only in the dedicated Prisma image.
      set -- --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222 --window-position=0,0 --window-size=860,1864 --force-device-scale-factor=2
    else
      set --
    fi
    exec google-chrome-stable "$@" \
      --user-data-dir=/data/profiles/default \
      --start-maximized \
      --no-first-run --no-default-browser-check "$start_url"
    ;;
esac
