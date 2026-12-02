FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl gnupg xvfb x11vnc openbox novnc websockify dbus-x11 x11-utils supervisor fonts-liberation && \
    curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg && \
    echo 'deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main' > /etc/apt/sources.list.d/google-chrome.list && \
    apt-get update && apt-get install -y --no-install-recommends google-chrome-stable && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 10001 browser && mkdir -p /data/profiles && chown -R browser:browser /data
COPY supervisord.conf /etc/supervisor/conf.d/orbrowser.conf
ENV DISPLAY=:99 HOME=/home/browser
USER browser
CMD ["supervisord", "-n", "-c", "/etc/supervisor/conf.d/orbrowser.conf"]
