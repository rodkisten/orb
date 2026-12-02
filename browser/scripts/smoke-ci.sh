#!/usr/bin/env bash

# Valida o container de maneira isolada, exclusivamente em runners efêmeros.
# Nunca executar contra o perfil pessoal ou o arquivo de senha da VPS.
set -euo pipefail

# Restringe a geração de credenciais temporárias aos ambientes de CI.
if [[ "${CI:-}" != "true" ]]; then
  printf '%s\n' "ORBrowser smoke: permitido apenas em CI." >&2
  exit 64
fi

# Calcula o caminho absoluto de configuração sem depender do diretório corrente.
BROWSER_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"

# Garante que uma senha já provisionada não seja substituída por uma senha de teste.
if [[ -e "$BROWSER_DIR/secrets/vnc.pass" ]]; then
  printf '%s\n' "ORBrowser smoke: arquivo VNC preexistente; abortando." >&2
  exit 65
fi

# Libera somente os recursos do projeto de teste ao encerrar, inclusive se houver falha.
cleanup() {
  docker compose --project-directory "$BROWSER_DIR" \
    -f "$BROWSER_DIR/compose.yaml" logs --no-color --tail 100 || true
  docker compose --project-directory "$BROWSER_DIR" \
    -f "$BROWSER_DIR/compose.yaml" down --volumes --remove-orphans || true
}
trap cleanup EXIT

# Constrói a imagem a partir dos próprios arquivos versionados no pull request.
docker compose --project-directory "$BROWSER_DIR" \
  -f "$BROWSER_DIR/compose.yaml" build orbrowser

# Confirma que o executável instalado é o Google Chrome Stable, não Chromium.
docker run --rm --entrypoint google-chrome-stable browser-orbrowser:latest --version

# Cria uma senha descartável no volume local do runner, sem registrar seu conteúdo.
mkdir -p "$BROWSER_DIR/secrets"
VNC_PASSWORD="$(openssl rand -hex 24)"
docker run --rm --user 0:0 --entrypoint /bin/sh \
  -e VNC_PASSWORD="$VNC_PASSWORD" \
  -v "$BROWSER_DIR/secrets:/secrets" \
  browser-orbrowser:latest \
  -c 'x11vnc -storepasswd "$VNC_PASSWORD" /secrets/vnc.pass >/dev/null 2>&1 && chown 10001:10001 /secrets/vnc.pass && chmod 600 /secrets/vnc.pass'
unset VNC_PASSWORD

# Inicializa a configuração completa com porta vinculada apenas ao localhost.
docker compose --project-directory "$BROWSER_DIR" \
  -f "$BROWSER_DIR/compose.yaml" up -d --no-build orbrowser

# Bloqueia qualquer regressão que publique o desktop em uma interface pública.
PORTA_PUBLICADA="$(docker port orbrowser 6080/tcp)"
if [[ "$PORTA_PUBLICADA" != "127.0.0.1:6080" ]]; then
  printf 'ORBrowser smoke: publicação insegura: %s\n' "$PORTA_PUBLICADA" >&2
  exit 66
fi

# Acompanha o estado efetivo até obter processos prontos e healthcheck aprovado.
# Um código de saída zero do docker compose up não garante navegador saudável.
for tentativa in $(seq 1 30); do
  ESTADO="$(docker inspect --format '{{.State.Status}}' orbrowser)"
  SAUDE="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' orbrowser)"
  printf 'Tentativa %s: status=%s health=%s\n' "$tentativa" "$ESTADO" "$SAUDE"

  if [[ "$ESTADO" == "running" && "$SAUDE" == "healthy" ]]; then
    # Confirma que o noVNC atende na interface privada do host.
    curl -fsS -o /dev/null http://127.0.0.1:6080/vnc.html
    # Exige que a nova interface compilada seja servida na mesma origem privada.
    curl -fsS -o /dev/null http://127.0.0.1:6080/desktop/
    # Valida a mesma regra de saúde utilizada pela receita administrativa do Host Agent.
    node "$BROWSER_DIR/scripts/health.mjs"
    printf '%s\n' "ORBrowser smoke aprovado."
    exit 0
  fi

  if [[ "$ESTADO" == "restarting" || "$ESTADO" == "exited" ]]; then
    printf '%s\n' "O container encerrou prematuramente." >&2
    break
  fi

  sleep 5
done

# Mantém o job vermelho quando o serviço não chegar a saudável.
printf '%s\n' "ORBrowser smoke falhou; consulte os logs do container." >&2
exit 1
