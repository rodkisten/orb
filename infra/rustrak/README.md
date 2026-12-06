# Rustrak (errors.migos.club)

SQLite deployment using the official Rustrak image. Bind to loopback only.
Supply a verified image tag or digest and credentials through Infisical or
the process environment. Do not commit secrets.

Run from this directory:

```sh
docker compose config --quiet
docker compose pull
docker compose up -d
docker compose ps
curl -fsS http://127.0.0.1:18080/ >/dev/null
```

Generate SESSION_SECRET_KEY with openssl rand -hex 32. CREATE_SUPERUSER uses
email:password on initial setup. Remove the bootstrap credential after verifying
login. Preserve the session secret across upgrades.

Before exposing the service, configure Cloudflare Tunnel to loopback and protect
the dashboard and management API with Access. Only verified Sentry ingestion
routes should bypass interactive authentication. Test ingestion separately.
Do not enable public access to the entire API.

Before upgrades, stop the service and back up the entire /data volume, including
SQLite sidecar files. Test restoration before relying on backups. Never use
docker compose down -v.

Upstream: https://github.com/rustrak/rustrak

## Provisioning

Run `bash provision.sh` and `bash smoke.sh` from this directory.

TODO: migrate DSN distribution to Infisical once its integration is ready. Until then keep `.env.projects.json` local and ignored; never commit administrative credentials.
