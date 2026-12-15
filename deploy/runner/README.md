# Orb Runner deployment

Use a dedicated VM or isolated Docker daemon for repository execution. Do not grant the runner access to the production Docker socket. Docker group membership is effectively root access.

1. Provision a dedicated builder and registry credentials.
2. Set NODE_BASE, RUST_BASE and PYTHON_BASE to trusted upstream image references pinned by digest, PNPM_VERSION to an exact version, and ORB_RUNNER_REGISTRY / ORB_RUNNER_BUILDER.
3. Run bash deploy/runner/publish-images.sh and copy the resulting digest references into the protected environment file.
4. Run sudo bash deploy/runner/install.sh. This does not start or enable the service.
5. Configure the dedicated rootless Docker daemon, registry authentication, repository allowlist and random bearer token. Set ORB_RUNNER_DOCKER_HOST to the runner-owned rootless socket.
6. The production edge uses the remotely managed tunnel `orb-runner-vps` at `runner.orb.migos.club`, protected by the `orb · Runner` Access application and the existing `orb-bootstrap` service token. Install the connector with `sudo bash deploy/runner/install-tunnel.sh`. The script installs `cloudflared` from Cloudflare's signed APT repository when needed, fetches the remote tunnel token with a short-lived in-memory API token, and never commits either credential.
7. Synchronize the local bearer token to the GitHub production secret `ORB_RUNNER_TOKEN`, deploy the API, then validate a real job for each language before enabling production use. Use deploy/runner/control.sh for submit, status, logs, watch and cancellation.

Python requires hashed wheel dependencies including pytest/ruff where needed. Rust requires a Cargo.lock. Node supports npm and pnpm lockfiles. Repository Dockerfile builds are not enabled yet.

## Production edge

- Tunnel: `orb-runner-vps`
- Hostname: `runner.orb.migos.club`
- Origin: `http://127.0.0.1:8789`
- Access: service-auth only
- Expected anonymous response: HTTP `403`
- Expected authenticated Runner probe: Access-only `401`, Access + Runner bearer `404` for a nonexistent job

## Current operational documentation

- [Runner architecture, developer execution and sessions](../../docs/runner.md)
- [Patch artifacts and checkpoint retrieval](../../docs/runner-artifacts.md)
- [Administrative upgrades and drain](../../docs/runner-admin-deployment.md)
- [Verified releases and open gates](../../docs/runner-validation.md)

These guides supersede earlier fixed-task-only and archive-only instructions. Existing installations use the root-owned supervisor for runtime upgrades; base-image publication and refresh are independent. Do not rerun bootstrap to upgrade an existing service.
