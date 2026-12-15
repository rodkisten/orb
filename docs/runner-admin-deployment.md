# Runner administrative deployment

The Runner and Host Agent are separate services. Worker production deployment does not activate the VPS Runner. Host Agent runs unprivileged and cannot approve a privileged upgrade.

## Installed supervisor

Root-owned /opt/orb-admin/source is a clean main checkout with fixed origin https://github.com/rodkisten/orb.git. Preflight checks ownership, permissions, symlinks, branch, origin and cleanliness. It does not establish cryptographic provenance; the administrator must verify the intended release. The supervisor never fetches arbitrary source or installs dependencies on demand.

```bash
SHA=2c94116be140def80f019c475c563301bcd4e263
ADMIN=/opt/orb-admin/source
sudo git -C "$ADMIN" fetch origin main
sudo git -C "$ADMIN" merge-base --is-ancestor "$SHA" origin/main
sudo git -C "$ADMIN" merge --ff-only "$SHA"
test "$(sudo git -C "$ADMIN" rev-parse HEAD)" = "$SHA"
sudo /opt/orb-admin/bin/supervisor-preflight.sh
sudo /opt/orb-admin/bin/approve-upgrade.sh
sudo /opt/orb-admin/bin/upgrade-status.sh
sudo /opt/orb/bin/orb-runner info
```

Replace SHA with the independently verified intended release. Approval schedules a fixed systemd oneshot; it does not mean activation completed. Poll status and live releaseSha until matching, check service active and admission reopened. The advisory request helper and Host Agent runner-upgrade-request recipe do not grant approval or prove deployment.

## Drain and atomic activation

Supervisor serializes upgrades with a lock, closes SQLite admission as orb-runner, waits up to 600 seconds for queued/running counts to reach zero, activates candidate, verifies authenticated live identity and resumes. Session operations insert running rows into the same jobs database so administrative drain sees them. Existing queued jobs remain claimable; new work receives 503. Timeout attempts resume; unexpected failures may leave admission closed. On activation failure the previous release is restored and admission resumes only if previous live identity and symlink are confirmed.

Candidate lives under /opt/orb/runner-releases/<sha>; /opt/orb/runner-current is atomically switched. Runtime activation uses approved base-image digests already configured in /etc/orb-runner.env. Base image publication is independent via runner-base-images.yml; refresh-base-images.sh resolves and smoke-tests published digests and updates protected bindings. Do not grant root shell, unrestricted sudo or production Docker socket access to the Host Agent.

## Troubleshooting

```bash
sudo /opt/orb-admin/bin/upgrade-status.sh
sudo journalctl -u orb-runner-upgrade.service -n 100 --no-pager
sudo systemctl is-active orb-runner.service
sudo /opt/orb/bin/orb-runner info
```

A stale administrative checkout can produce already_active without installing the desired SHA. Inspect identity, do not retry blindly. Preserve active and previous releases. See [atomic releases](runner-atomic-releases.md) and [validation](runner-validation.md). Abrupt session interruption/orphan recovery remains an open production drill.
