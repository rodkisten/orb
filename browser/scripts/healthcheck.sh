#!/bin/sh

# Falha imediatamente se algum comando necessário falhar.
set -eu

# Confirma que o desktop continua disponível exclusivamente no serviço local.
curl --fail --silent --show-error --max-time 3   http://127.0.0.1:6080/desktop/ >/dev/null

# O navegador deve ter seu processo principal ativo, não só uma janela de erro.
# Lê os argumentos de /proc sem depender do nome truncado mostrado pelo ps.
encontrado=0
for arquivo in /proc/[0-9]*/cmdline; do
  [ -r "$arquivo" ] || continue
  comando="$(tr '\000' ' ' < "$arquivo" 2>/dev/null)" || continue
  case "$comando" in
    *chrome*--user-data-dir=/data/profiles/default*)
      # Processos subordinados usam --type= e não representam a janela principal.
      case "$comando" in
        *--type=*) ;;
        *) encontrado=1 ;;
      esac
      ;;
  esac
done

if [ "$encontrado" -ne 1 ]; then
  printf '%s\n' "ORBrowser: processo principal do Chrome indisponível." >&2
  exit 1
fi

# Chrome registra uma trava de instância associada ao computador anterior.
# Sob hostname fixo, uma nova trava de outro host indica bloqueio do perfil.
if [ -L /data/profiles/default/SingletonLock ]; then
  destino="$(readlink /data/profiles/default/SingletonLock)" || exit 1
  case "$destino" in
    "$(hostname)"-[0-9]*) ;;
    *)
      printf '%s\n' "ORBrowser: perfil bloqueado por outra instância." >&2
      exit 1
      ;;
  esac
fi

# Prisma additionally requires its private capture service and CDP endpoint.
if [ "${ORB_PRISMA:-0}" = 1 ]; then
  test -S /tmp/orbrowser/prisma/capture.sock
  curl --fail --silent --show-error --max-time 2 http://127.0.0.1:9222/json/version >/dev/null
fi
