# Orb Host Agent

The Host Agent is the trusted complement to the isolated Orb Runner. Runner remains for untrusted container execution; Host Agent intentionally updates and builds real VPS checkouts.

## Boundary

- runs as `rod`, never root;
- binds only to `127.0.0.1:8790`;
- fixed project allowlist and fixed recipes, never arbitrary shell;
- refuses dirty trees and verifies GitHub origin;
- fast-forwards clean behind checkouts; clean ahead/diverged checkouts are preserved under `refs/orb-host/backups/<project>/...` before resetting to the configured remote branch;
- serializes host jobs;
- requires its own bearer authentication token

## Recipes

`update`, `verify`, `build`, `typecheck`, `prettier`, `oxlint`, `oxfmt` (`oxformat` alias), `cargo`, `go`, `npm`, `pnpm`, `self-update`, `infisical-inspect`.

`infisical-inspect` is restricted to the Orb project and reports only the `rod-infisical` image, state, port bindings, networks and Docker Compose location. It intentionally never reads container environment variables or executes a command inside the container.

The generic `build` recipe verifies first and builds only after checks/tests pass.

## Infisical

A project may set `env.provider` to `infisical` with `projectId`, `environment`, `path`, and optional self-hosted `domain`. Commands are launched through `infisical run`; no generated `.env` is written.

For the production VPS, use `http://127.0.0.1:8093`. The public `secrets-kvm.migos.club` origin is reserved for the human UI behind Cloudflare Access. The Host Agent reports the detected Infisical container, loopback binding, health, Compose location and Machine Identity readiness in `/info` without exposing container environment variables or secret values.

Service authentication must use `INFISICAL_CLIENT_ID` + `INFISICAL_CLIENT_SECRET` (Universal Auth) or the compatibility token. Do not use a human CLI profile for the service.

## Verified outputs

Successful runs write `~/.local/share/orb-host-agent/verified/<project>.json`.

Build outputs live in `~/.local/share/orb-host-agent/releases/<project>/<sha>/`, with `current` atomically pointing at the latest successful release. Node build directories/package bins, Rust release executables, configured artifacts and Go `cmd/*` binaries are supported. The checkout itself stays on the verified SHA.

## Terminal

The agent tries tmux broadcast first. Without tmux it spools notifications and the installed Zsh `precmd` hook prints them before the next prompt.

## Install

`sudo bash deploy/host-agent/upgrade.sh`

The migration moves configuration into `~/.config/orb-host-agent`; legacy system configuration is used for bootstrap.

## Self-update architecture

The agent runs as a lingering systemd user service for rod, with NoNewPrivileges=true. Self-update does not invoke sudo. The initial root migration enables linger, migrates configuration and removes the old privileged helper.

The user-owned helper schedules an independent transient systemd user service. The delay runs inside that service instead of using a transient timer, so the updater is already in a separate cgroup before restarting the Host Agent. The supervisor acquires a lock, requires a clean main checkout, fetches origin/main and merges only with --ff-only. Divergent local history is not discarded by this supervisor (the generic project update recipe has a separate backup/reset policy).

Runtime releases live at ~/.local/share/orb-host-agent/runtime/<sha>. The supervisor publishes the runtime and atomically switches current, restarts the service and checks the authenticated info response for the expected runtimeSha. If verification fails it restores the previous symlink and restarts again. Legacy rollback targets may omit runtimeSha.

After success, helper scripts are refreshed and retention runs under the update lock. The five newest releases by directory modification time are retained, plus active and previous releases. Non-SHA directories and symlinks are ignored. Retention failure does not invalidate a healthy runtime.

## Status and MCP

GET /info includes runtimeSha and selfUpdate. GET /self-update/status exposes the dedicated status contract. The persisted file is self-update.status under ORB_HOST_STATE (default ~/.local/state/orb-host-agent).

| State           | Meaning                                         |
| --------------- | ----------------------------------------------- |
| applying        | Supervisor started applying a release           |
| healthy         | Runtime passed health and SHA verification      |
| rolled_back     | Update failed and previous release was restored |
| rollback_failed | Manual intervention required                    |

The status contains state, targetSha and updatedAt. The runtimeSha identifies the running release, not merely the checkout.

MCP tools: host_info, host_run (project orb, recipe self-update), host_status, host_logs, host_cancel and host_self_update_status. Registration in source does not prove the deployed connector has discovered these tools.

## Operations and troubleshooting

```bash
# Consulta o estado do serviço do usuário.
systemctl --user status orb-host-agent
# Consulta a versão em execução pela API autenticada local.
~/.local/bin/orb-host-agent info
# Exibe o destino atual do runtime.
readlink -f ~/.local/share/orb-host-agent/runtime/current
# Consulta os logs do serviço sem reiniciá-lo.
journalctl --user -u orb-host-agent -n 100 --no-pager
# Executa testes a partir da raiz do repositório.
npm --prefix packages/host-agent test
```

The Zsh precmd hook displays queued update outcome notifications on the next prompt. No tmux is required.

## Workflow outcome verification

The self-update dispatch polls authenticated /info after the scheduling job succeeds. It ignores status timestamps older than the request, tolerates temporary connection failures during restart, requires healthy plus matching runtimeSha and targetSha, and fails on rollback or timeout. New runtimes propagate the job ID through ORB_HOST_UPDATE_ID to the transient supervisor and persist updateId. Manual invocations generate a UUID. Legacy status without an ID uses timestamp fallback during migration, which still assumes synchronized clocks and no concurrent external updates.

## Validation and open work

- Runtime tests workflow: .github/workflows/host-agent-tests.yml. Bash syntax and unit/retention tests run on Node 22.
- Verified successful CI run: https://github.com/rodkisten/orb/actions/runs/46428403334 (5a65040).
- The earlier contract test failure was caused by paths relative to the working directory; fixtures now resolve relative to import.meta.url.
- Pending: supervisor failure/rollback integration tests, interrupted update recovery, deployment/connector discovery and real VPS end-to-end validation.
- No real VPS retention or rollback has been verified in this development sequence.

## Dedicated Cloudflare tunnel

On 2026-11-30 remote dispatch 46430628903 failed with HTTP 530 before the job was queued. DNS pointed to the down orb-runner-vps tunnel. A separate remotely managed orb-host-kvm4 tunnel was created (17e6ab82-d585-4270-a53d-7404ec8da6e3), routing host.orb.migos.club to http://127.0.0.1:8790 with a default 404. Existing Access service authentication policy was verified and ingress JWT validation enabled for its audience and photointel team. DNS was migrated on 2026-11-30 after the new connector became healthy. The proxied CNAME now points to 17e6ab82-d585-4270-a53d-7404ec8da6e3.cfargotunnel.com. Run 46434506154 confirmed authenticated job submission and log streaming; the legacy refresh helper reported switching to db1fbd3 and scheduling restart. Supervisor outcome remains unverified at this checkpoint. Install a dedicated host-network cloudflared service using a securely supplied tunnel token; never commit the token or expose port 8790. Verify authenticated /info before retrying self-update. Existing Docker tunnel and Runner routes remain untouched.

### Dedicated connector bootstrap

Run `sudo bash deploy/host-agent/install-tunnel.sh` from a trusted checkout with cloudflared installed. Paste the dedicated tunnel token from Zero Trust into the hidden prompt. The script creates only orb-host-tunnel.service and stores the token in a root-only file. Check `systemctl status orb-host-tunnel` and Cloudflare tunnel health before migrating DNS. Existing cloudflared services are not restarted.

### Restart polling compatibility

Job status and log GET requests tolerate transient restart failures with bounded per-request timeouts. Missing legacy update IDs remain empty so timestamp fallback can work. The first legacy helper may still switch runtime without writing supervisor status; job success alone does not prove supervisor health.

## Documentation maintenance

Each implementation batch should update the relevant documentation alongside code, recording architecture decisions, operational commands, security boundaries, API/MCP contracts, tests, known limitations and verified outcomes. Do not describe a published change as deployed or validated without evidence.

## Verificação local na VPS

O serviço de usuário e o túnel dedicado estavam ativos durante o provisionamento do MCP nativo. `~/.local/bin/orb-host-agent info` confirmou o projeto `orb`, o SHA do runtime e as receitas listadas neste documento. O endpoint público de Host Agent respondeu HTTP 403 sem autenticação. Para acesso remoto, use o Worker e a política de Access já configurados.

### Verified 2026-12-01 recovery

The running Host Agent confirmed `rod-infisical:8080` is bound to `127.0.0.1:8093` and that `/api/status` returns HTTP 200 locally without Access redirect. The GitHub-side connector failure investigated at the same time was independent: production mixed a Ploocky App identity with the Orbot Installation ID. The Worker was corrected and GitHub MCP reads were verified again.

The remaining Infisical item at this checkpoint is Machine Identity provisioning for the Host Agent itself. `/info` reported `machineIdentity.configured=false`; this does not block GitHub tools. See [the recovery runbook](runbooks/orbot-infisical-recovery-2026-12-01.md).

### Machine Identity provisioning endpoint

The authenticated Host Agent API exposes `POST /admin/infisical-machine-identity` for the narrow purpose of installing the Infisical Universal Auth identity. The route uses the regular Host Agent Bearer token and remains behind the Cloudflare Access service-token policy.

The request accepts only `clientId` and `clientSecret`. The service:

1. requires the detected Infisical endpoint to be exactly `http://127.0.0.1:8093`;
2. validates the candidate credentials before writing anything;
3. requires a successful Universal Auth login and a real read from `prod/orb`;
4. writes only `INFISICAL_API_URL`, `INFISICAL_DOMAIN`, `INFISICAL_CLIENT_ID` and `INFISICAL_CLIENT_SECRET` to the private Host Agent environment file;
5. writes atomically with mode 0600;
6. updates the live process environment only after validation succeeds;
7. never returns or logs the submitted secret.

The workflow `.github/workflows/sync-host-infisical.yml` performs the cross-environment handoff. Its first job runs inside `infisical-bootstrap`, uses the scoped bootstrap identity to read the Orbot credentials, mints a short-lived Orbot installation token and copies only the Machine Identity credentials into the `production` environment. The second job uses production Access/Host Agent credentials to call the provisioning endpoint and verifies `machineIdentity.configured=true`, `localLogin=succeeded` and `canReadOrbSecrets=true`.

## Direct exec channel

The Host Agent exposes a second, intentionally isolated authentication domain for direct command execution.

Routes:

- `GET /v1/health`;
- `GET /v1/jobs`;
- `POST /v1/exec`;
- `GET /v1/jobs/:id`;
- `GET /v1/jobs/:id/logs`;
- `POST /v1/jobs/:id/cancel`;
- `GET /v1/jobs/:id/stream`.

The `/v1/*` surface never accepts `ORB_HOST_TOKEN`. It requires a distinct `ORB_EXEC_TOKEN`, and the Host Agent rejects reuse of the administrative credential.

Direct exec is constrained to registered projects, `runtime=host`, local checkout mode, a bounded timeout and an executable allowlist:

Legacy toolchains: `node`, `python3`, `bash`, `zsh`, `cargo`, `rustc`, `go`, `npm`, `pnpm`.

Additional inspection commands: `ls`, `pwd`, `tree`, `cat`, `head`, `tail`, `stat`, `file`, `wc`, `rg`, `grep`, `sort`, `uniq`, `cut`, `diff`, `uname`, `uptime`, `df`, `du`, `free`, `ps`. The command grammar is deliberately restrictive: arguments are bounded; absolute paths, parent traversal, unrecognized flags and output-file options are rejected. `find`, `jq` and `git` remain outside the inspection surface until their argument grammars have been audited. Validation is shared through `packages/host-agent/src/exec-policy.mjs` and applied by both the MCP and Host Agent. Legacy toolchain entries retain historical behavior; they are not a sandbox.

The authenticated admin route `POST /admin/exec-token` rotates the dedicated token. Rotation validates a 64-character lowercase hex token, persists it atomically in the private Host Agent env file with mode 0600 and updates the live `/v1/*` authentication digest without restarting the service.

GitHub workflow `.github/workflows/rotate-host-exec-token.yml` is the canonical rotation path. It:

1. generates a fresh 256-bit token;
2. stores it as `ORB_HOST_AGENT_EXEC_TOKEN` in the `production` environment;
3. provisions the Host Agent through the normal Access + administrative Bearer boundary;
4. proves `/v1/health`;
5. executes `node --version` through `/v1/exec` and verifies stdout;
6. dispatches an API-only production deployment.

The MCP Worker consumes the same production secret as `ORB_HOST_AGENT_EXEC_TOKEN` and exposes:

- `host_exec`;
- `host_exec_list`;
- `host_exec_status`;
- `host_exec_logs`;
- `host_exec_cancel`.

The regular recipe tools continue to use `ORB_HOST_AGENT_TOKEN`; exec tools use only the dedicated exec token.

### Verified 2026-12-02

Host Agent checks passed on `cf2233080de1c245fca7f293200ecde0f57ed848`: `node-test`, `bash-check` and `typecheck`.

Self-update `9db45ecb-3458-465c-9534-82d7e1c5faa0` activated the same runtime with healthy status.

Token rotation workflow `46776484223` completed successfully and its direct `node --version` smoke passed.

API-only deployment `46776517290` completed successfully. The deployment MCP smoke requires all five `host_exec*` tools, so production deployment success proves they are registered by the deployed MCP server. A ChatGPT connector refresh may still be required for an existing conversation to rediscover the new tool catalog.
