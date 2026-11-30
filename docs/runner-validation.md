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
