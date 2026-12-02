# Runner operational validation

Companion to [Runner architecture](runner.md).

## 2026-11-30 — pnpm offline regression

- Job `75f90159-52d4-4dd3-a6cf-190e2223f50e` reached container execution but attempted registry access. Keep `--network=none` and the read-only root filesystem.
- Commits `d0123bb` and `d3e4530` add `npm_config_verify_deps_before_run=false` and `npm_config_offline=true` to the executor and regression assertions for container arguments.
- [CI 46535409070](https://github.com/rodkisten/orb/actions/runs/46535409070) and [maintenance 46535409067](https://github.com/rodkisten/orb/actions/runs/46535409067) passed.
- Follow-up typecheck `15f1f46e-3ca5-4a39-9156-931cc66915b6` targets `d3e453049f13e62bacd639f68528430816d8c719`. Last observed state: running, preparing image, cursor 1429.
- [Production run 46512981483](https://github.com/rodkisten/orb/actions/runs/46512981483) failed separately in frontend domain verification with a shell quoting error after asset publication.

## Acceptance checklist

- [x] Remote MCP submission and log retrieval.
- [x] Offline configuration regression assertions and CI.
- [ ] Confirm installed executor SHA using authenticated `/info` or `orb-runner info`; submitted repository SHA is not executor identity.
- [ ] Confirm pnpm 12 respects runtime settings and no registry access occurs.
- [ ] Verify workspace symlink resolution and successful typecheck/build.
- [ ] Verify native host agent and isolated runner deployment independently.

Do not mark the runner homologated until the real execution checks pass. Record subsequent job IDs, installed release SHA, outcomes and remediation here.

## Follow-up execution

The second typecheck reached `image_ready`, `container_start`, `workspace_copy_done` and `command_start`, then attempted registry downloads again (cursor 1466). Executor release remains unverified. Existing `deploy/runner/upgrade.sh` already runs tests, snapshots the installation and supports rollback; its readiness probe currently checks HTTP 401 before requesting authenticated info. Production workflow targets do not include the isolated runner. Do not confuse Host Agent self-update with runner upgrade. Next gate: authenticated runner identity, then upgrade through a trusted administrative path if stale.

## Upgrade hardening

The upgrade script now captures the expected checkout SHA, compares it with `/opt/orb/RELEASE_SHA` after the authenticated info request, and retains the rollback trap until both checks succeed. The release marker check is not a substitute for comparing the live service identity. Remote deployment and runtime smoke tests remain pending.

### Live identity gate

The authenticated `/info` response exposes `releaseSha` from service startup (`service.mjs`). Upgrade now parses and validates that value and requires it to match the trusted checkout SHA, in addition to the on-disk marker. Malformed JSON, missing identity or mismatched identity must fail the upgrade while rollback is armed. Production deployment of the earlier offline fix failed (run 46535527945); installed release is still unverified.

## Remote identity probe

Use the manually dispatched `runner-identity.yml` workflow to read authenticated `/info` using existing production credentials. It reports the installed SHA and warns on mismatch without modifying the VPS. The second typecheck job has reached failed state. Do not grant sudo access to the user-writable project checkout; a remote administrative upgrade requires a separately trusted root-owned release mechanism.

### Identity probe result

[Run 46536257801](https://github.com/rodkisten/orb/actions/runs/46536257801) failed with HTTP 404 from authenticated GET `https://runner.orb.migos.club/info`. Job submission and status routes previously worked. This is consistent with an older installed service or route mismatch, not definitive proof of its release. Verify locally and upgrade from a trusted administrative checkout. Do not retry the same probe until the deployment or routing changes.

## 2026-12-02 — Node Git workspace fix

The reported failure had two independent causes by design:

1. preparation exported repository files with `git archive`, so the execution workspace contained no `.git`;
2. execution uses `--network=none`, so remote `git pull` is intentionally unavailable inside untrusted jobs.

The fix preserves a shallow, credential-free Git database for Node/npm/pnpm profiles after the authenticated immutable fetch. Execution now checks `git rev-parse --verify HEAD` before starting Node tasks. The Node base Dockerfile also explicitly installs Git for future base-image rebuilds.

The safe remote-sync UX is `runner_submit_ref`: resolve branch through the GitHub App, then submit the resolved immutable SHA.

Validation on the real Orb checkout:

- Node tests `baa898e6-a625-49a4-bca9-9207391791d3`: success;
- typecheck `a5ad475f-89bc-48c4-a086-ae6df7ce30b0`: success;
- bash-check `19467393-88e9-49eb-bc89-2c65d08b94fb`: success;
- final Node tests `cc42b2b1-7ffe-4e24-80fa-6cebbc33ca8c`: success;
- final typecheck `e1e7ec9a-d8d1-4676-b3b1-a3b5a87bd8ab`: success.

The new integration test creates a local temporary Git repository, materializes the Runner workspace metadata and proves clean `git status`, exact `rev-parse HEAD`, public `origin`, absence of credential configuration and removal of transient `FETCH_HEAD`.

Live Runner deployment remains a separate root-owned administrative operation.


## 2026-12-02 — Live upgrade handoff

Final formatted release candidate: `855a3aed4f92b94c45b267ae3bcb60f0ece10309`.

- CI run `46781253501`: success.
- Production API job in run `46781366307`: success.
- The same production run failed only in the unrelated web job at `Verify federated module`; API publication completed successfully.
- Live isolated Runner still reports release `11ac7ab7e5ae5536df89b5715a8a4f8679e57c0a`, so Git-aware workspace behavior is not active there yet.
- Host Agent upgrade request job `eee229f8-0066-40d8-b760-f8dd0b7618d0` completed with state `awaiting_approval`.
- GitHub Actions request run `46781879001`: success.

The remaining gate is intentionally privileged: synchronize the root-owned administrative source at `/opt/orb-admin/source` to the exact release SHA and invoke the installed fixed upgrade supervisor. After activation, verify `runner_info.releaseSha` and run `git-head` / `git-status` through the isolated Runner.
