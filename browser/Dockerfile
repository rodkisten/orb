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

COPY --chown=browser:browser --chmod=0644 supervisord.conf /home/browser/orbrowser.conf
COPY scripts/entrypoint.sh /usr/local/bin/orbrowser-entrypoint
COPY scripts/launch.sh /usr/local/bin/orbrowser-launch
RUN chmod 755 /usr/local/bin/orbrowser-entrypoint /usr/local/bin/orbrowser-launch

ENV DISPLAY=:99 HOME=/home/browser
USER browser
RUN test -r /home/browser/orbrowser.conf
ENTRYPOINT ["/usr/local/bin/orbrowser-entrypoint"]
