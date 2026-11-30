# Native MCP VPS runbook

## 1. Prerequisites

Use a trusted clean checkout, Node >=22.13, pnpm matching the project pin, git, tar and optionally Infisical CLI. Discover personal installations with `mise which node`, `mise which pnpm`, and `mise which infisical`; use Vite Plus only as a fallback. Inspect `file` and resolved paths before installing verified runtimes into a root-owned system location. Do not grant a service access to a personal home directory.

## 2. Provision or recover

Run `bash vps/deploy/provision.sh` as the deployment user for a fresh installation. It validates a frozen dependency installation before copying to /opt/orb. If the directory already exists, inspect `sudo ls -lah /opt/orb`, `cat /opt/orb/.orb-release`, and `systemctl show orb-runner -p WorkingDirectory -p User --no-pager`. Never delete a shared release. On rod-kvm4 the runner uses /opt/orb and listens on 8789. A partial provision copied the release but failed to install the MCP unit because root could not find node/pnpm.

## 3. Service runtime

On the observed host, verified Mise executables were copied into /opt/orb-mcp-runtime/bin (Node 24.22.3, pnpm launcher, Infisical 0.45.15). For a fresh host prefer independently verified system packages or trusted release binaries; copying a non-standalone launcher may not work. Never execute untrusted user-controlled binaries as root. Keep the existing runner runtime untouched.

```sh
sudo env PATH=/opt/orb-mcp-runtime/bin:/usr/sbin:/usr/bin:/sbin:/bin bash /opt/orb/vps/deploy/install.sh
sudo mkdir -p /etc/systemd/system/orb-mcp.service.d
sudo tee /etc/systemd/system/orb-mcp.service.d/runtime.conf >/dev/null <<'EOF'
[Service]
Environment="PATH=/opt/orb-mcp-runtime/bin:/usr/local/bin:/usr/bin:/bin"
EOF
sudo systemctl daemon-reload
sudo -u orb-mcp -H env PATH=/opt/orb-mcp-runtime/bin:/usr/bin:/bin sh -c 'cd /opt/orb && node -v && pnpm -v && infisical --version'
```

A permission error canonicalizing `--dir .` occurred when testing from /home/rod; changing to /opt/orb fixed it. Do not relax ProtectHome.

## 4. Read-only filesystem troubleshooting

The transient systemd test succeeded but pnpm fell back from the pinned 12.22.0 to 12.23.0 with ERR_PNPM_STORE_DIR_OPEN_OPERATION_LOCK. Creating writable XDG cache/data/config directories and setting PNPM_HOME and npm_config_store_dir did not resolve the engine lock. These are diagnostic attempts, not a validated fix.

Resolution: main now invokes Node with the installed tsx loader directly in both startup modes. Keep pnpm for installation and tests. The operator confirmed the loader import probe succeeds under the protected systemd sandbox.

```sh
sudo systemd-run --wait --pipe --collect -p User=orb-mcp -p ProtectHome=true -p ProtectSystem=strict -p ReadWritePaths=/var/lib/orb-mcp -p WorkingDirectory=/opt/orb/vps /opt/orb-mcp-runtime/bin/node --import tsx --input-type=module -e 'console.log("tsx ready")'
```

The import probe is validated; full server startup remains pending credentials. On a shared release, review and apply only the updated start.sh from a trusted commit after bash syntax validation, preserving a backup. Do not replace the runner release. Record the local override until a coordinated update.

## 5. Secrets and activation (pending)

Follow README.md for environment or Infisical configuration. Use a scoped machine identity and never print or commit credentials. Token renewal is not implemented. Keep the MCP on loopback 8788; do not expose staging bearer authentication publicly. Verify health, logs and both services before enabling boot startup. Native remote execution is a separate pending capability.

## 6. Updates

Update this runbook in the same change as deployment behavior. Record failed attempts separately from verified steps. Coordinate release changes with the isolated runner when sharing /opt/orb. Do not run update.sh blindly on a shared release.
