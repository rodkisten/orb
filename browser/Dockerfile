# Compila a interface sem incluir Node.js na imagem final do navegador.
FROM node:24-bookworm-slim AS orbrowser-client
WORKDIR /opt/orbrowser/client
COPY client/package.json client/tsconfig.json client/vite.config.ts client/index.html ./
COPY client/src ./src
RUN npm install --no-audit --no-fund && npm run build

FROM node:24-bookworm-slim AS prisma-runtime
WORKDIR /opt/prisma
COPY --from=prisma package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY --from=prisma *.mjs ./

FROM debian:bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl gnupg xvfb x11vnc openbox novnc websockify \
    dbus-x11 x11-utils supervisor fonts-liberation libnss3 procps \
    && curl -fsSL https://dl.google.com/linux/linux_signing_key.pub \
       | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
    && echo 'deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main' \
       > /etc/apt/sources.list.d/google-chrome.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends google-chrome-stable \
    && rm -rf /var/lib/apt/lists/*

RUN useradd --create-home --uid 10001 browser \
    && mkdir -p /data/profiles /data/artifacts /tmp/orbrowser \
    && chown -R browser:browser /data /tmp/orbrowser

# Reutiliza o mesmo servidor web e o mesmo Access do noVNC, em /desktop/.
COPY --from=orbrowser-client /opt/orbrowser/web/desktop/ /usr/share/novnc/desktop/
COPY --chown=browser:browser --chmod=0644 supervisord.conf /home/browser/orbrowser.conf
COPY scripts/entrypoint.sh /usr/local/bin/orbrowser-entrypoint
COPY scripts/launch.sh /usr/local/bin/orbrowser-launch
COPY scripts/healthcheck.sh /usr/local/bin/orbrowser-healthcheck
RUN chmod 755 /usr/local/bin/orbrowser-entrypoint /usr/local/bin/orbrowser-launch /usr/local/bin/orbrowser-healthcheck

COPY --from=prisma-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=prisma-runtime /opt/prisma /opt/prisma
RUN chmod -R a+rX /opt/prisma

ARG PRISMA_SCRIPTCAT=0
RUN if [ "$PRISMA_SCRIPTCAT" = 1 ]; then \
      mkdir -p /etc/opt/chrome/policies/managed && \
      printf '%s\n' '{"ExtensionInstallForcelist":["ndcooeababalnlpkfedmmbbbgkljhpjf;https://clients2.google.com/service/update2/crx"]}' \
        > /etc/opt/chrome/policies/managed/prisma-scriptcat.json; \
    fi

ENV DISPLAY=:99 HOME=/home/browser
USER browser
RUN test -r /home/browser/orbrowser.conf
ENTRYPOINT ["/usr/local/bin/orbrowser-entrypoint"]
