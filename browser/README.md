# ORBrowser

Experimental foundation for a private browser laboratory. Chrome Stable runs as an unprivileged user with its sandbox enabled. No CDP port is exposed or enabled yet.

## Provisioning (manual, after review)

On an amd64 Docker host, from this directory, create an x11vnc password file interactively using x11vnc -storepasswd secrets/vnc.pass. Restrict directory access and ensure UID 10001 can read the file. Never commit the password. Run docker compose config, then docker compose up --build -d. Verify Chrome actually starts using docker compose logs and inspect the desktop. The HTTP health check alone does not prove Chrome is running.

Access via SSH local forwarding of port 6080, then open http://localhost:6080/vnc.html. Do not publish VNC or noVNC on public interfaces. noVNC binds inside the container; Docker publishes only on host loopback. Use a dedicated Docker network and do not attach unrelated containers.

## Pending

Validate Chrome sandbox on the target Docker kernel without disabling it; validate password permissions, process health and resource usage; add Playwright/CDP privately, manual takeover, profile isolation, authenticated Cloudflare access, redacted artifacts, and narrow Host Agent recipes. No production deployment until these checks pass. Existing swap is unchanged.
