# Runner administrative deployment

The Host Agent runs as an unprivileged user service. Its installer removes the legacy sudoers entry. Preserve that boundary.

## Recovery

The production identity probe returned HTTP 404 while job routes worked. The installed release is unknown.

An administrator must prepare a trusted checkout of rodkisten/orb at the intended main SHA, with the pinned compiler dependency required by deploy/runner/install.sh. Do not execute a user-writable checkout as root. From that trusted checkout, run deploy/runner/upgrade.sh as root. Schedule the operation independently of SSH if necessary. The upgrade checks the authenticated live release and disk marker.

After the upgrade, dispatch runner-identity.yml and submit a real isolated typecheck. Keep network isolation enabled.

## Remote deployment contract

A future administrative supervisor must be root-owned, use a fixed repository and trusted release source, serialize updates, reject arbitrary commands and paths, expose only a bounded upgrade operation, and record target SHA, live SHA and rollback outcome. The unprivileged Host Agent may request an approved operation but must not supply executable code or control the privileged checkout.

Do not add unrestricted sudo, Docker socket access or a root shell endpoint. A one-time administrator bootstrap is required unless an existing trusted administrative channel is verified.

## Acceptance

- Confirm root-owned release source and dependency provenance.
- Confirm no active jobs are interrupted unexpectedly.
- Confirm authenticated live SHA.
- Verify offline typecheck and build.
- Record rollback and smoke-test evidence in runner-validation.md.

## Administrative preflight

`deploy/runner/supervisor-preflight.sh` checks the fixed `/opt/orb-admin/source` checkout, root ownership, writable permissions, expected HTTPS origin, main branch and clean worktree. It does not install or update anything. This is a preliminary filesystem check, not cryptographic release verification or a complete supervisor. The administrator must independently establish trusted provenance and dependency integrity before executing an upgrade.

## Local supervisor implementation

The manual oneshot unit and fixed-path supervisor serialize administrative upgrades and invoke the preflight before the existing upgrade script. Install the helpers and unit only from an independently verified release, as root. The supervisor does not fetch or install dependencies, does not grant the Host Agent sudo, and is not remotely exposed. An administrator must drain the queue and verify the prepared checkout and dependencies before starting the unit. Contract tests check shell syntax and fixed-path configuration; they do not simulate a real privileged upgrade. Remote authorization and automatic queue draining remain pending.

## Installer and status

The first supervisor contract CI passed (run 46538265367). From the independently verified administrative checkout, an administrator can run `bash deploy/runner/install-supervisor.sh` as root. It installs the fixed helpers and unit without starting or enabling it. After manually draining jobs and preparing the release, start `orb-runner-upgrade.service` as root. Read `/opt/orb-admin/state/upgrade.status` for applying/completed/failed and inspect the systemd journal for details. A failed status does not certify rollback success. Automatic draining and remote authorization are not implemented.

## Admission gate

The queue persists a drain flag in SQLite and atomically rejects new inserts while draining. Existing queued jobs remain claimable. Authenticated GET `/admission` reports queued/running counts and the flag; submissions during drain receive HTTP 503. No remote mutation endpoint is exposed. The administrative control path, bounded wait, resume and integration tests remain pending. Existing installations require upgrade before this feature is available.

## Local admission controller

`deploy/runner/admission-control.mjs` provides fixed-path drain/resume/status operations for the default SQLite database. Execute as the orb-runner service account, not root, to avoid privileged access to user-controlled database files. It requires the admission schema to already exist; legacy installations need a separately coordinated first upgrade. The controller is not yet wired into the supervisor. Custom data paths are not supported by this initial controller.

## Integrated drain orchestration

Supervisor now closes admission as orb-runner, waits up to 600 seconds for queued and running counts to reach zero, and resumes after a successful upgrade. Timeout attempts to reopen admission; unexpected errors and upgrade failures leave it closed for operator recovery. Status distinguishes drain_unavailable, drain_failed, drain_timeout and resume_failed. Legacy installations without the gate require a coordinated initial upgrade; the supervisor refuses to bypass it. The installer copies the controller to a root-owned readable path outside the private administrative checkout. Contract tests are static; real service behavior remains unverified.

## Manual request and approval

The unprivileged request helper records a local advisory marker only. It does not notify root, invoke systemd, or establish a remote protocol. The administrator independently approves a verified prepared release using the fixed approval helper from trusted source; it never reads or executes the request marker. The status helper reads systemd and the administrative status file as root. These helpers are not yet integrated with Host Agent or MCP. Supervisor contract CI run 46542425461 passed before these additions.

## Host Agent request recipe

The `runner-upgrade-request` recipe is restricted to the rodkisten/orb project. It records a per-job advisory JSON marker under the Host Agent state directory, without syncing the checkout, running privileged commands, or marking a build verified. The normal terminal notification reports request creation, not upgrade completion. Job success means awaiting administrator approval. No root process consumes these markers automatically. MCP schema and administrative correlation remain pending.

## Workflow entry point

The Host Agent workflow accepts `runner-upgrade-request` as a manual recipe. Do not dispatch until the Host Agent runtime has been updated. A successful workflow indicates request creation only. Unit tests cover project restriction and request persistence without a checkout. MCP exposure and actual administrative approval remain separate.

## Live Host Agent validation

- Self-update workflow 46543749435 completed successfully.
- Runner upgrade request workflow 46544168201 completed successfully on the VPS.
- Terminal notification delivery has not been independently confirmed.
- The isolated runner is not upgraded by this recipe. Administrative bootstrap and a live admission/identity check remain required. A legacy runner without admission support requires a coordinated initial maintenance window; do not bypass the drain gate automatically.
