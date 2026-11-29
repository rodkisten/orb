# Orb Runner deployment

Use a dedicated VM or isolated Docker daemon for repository execution. Do not grant the runner access to the production Docker socket. Docker group membership is effectively root access.

1. Provision a dedicated builder and registry credentials.
2. Set NODE_BASE, RUST_BASE and PYTHON_BASE to trusted upstream image references pinned by digest, PNPM_VERSION to an exact version, and ORB_RUNNER_REGISTRY / ORB_RUNNER_BUILDER.
3. Run bash deploy/runner/publish-images.sh and copy the resulting digest references into the protected environment file.
4. Run sudo bash deploy/runner/install.sh. This does not start or enable the service.
5. Configure the dedicated rootless Docker daemon, registry authentication, repository allowlist and random bearer token. Set ORB_RUNNER_DOCKER_HOST to the runner-owned rootless socket.
6. Configure a Cloudflare Tunnel to loopback port 8789 with a service-token-only Access policy before connecting the MCP gateway.
7. Validate a real job for each language before enabling production use. Use deploy/runner/control.sh for submit, status, logs, watch and cancellation.

Python requires hashed wheel dependencies including pytest/ruff where needed. Rust requires a Cargo.lock. Node supports npm and pnpm lockfiles. Repository Dockerfile builds are not enabled yet.
