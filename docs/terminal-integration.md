# Terminal federation — worklog

Started: 2026-12-03. Direct main commits authorized. Canonical plan: https://github.com/rodverse/rodverse/blob/main/docs/module/federation/TERMINAL_WORKLOG.md.

Status vocabulary: planned, in progress, implemented (not verified), verified, blocked. Each increment records paths, commit links, test commands/results, deployment evidence, remaining risks and next step. Never mark production verified from source alone. No credentials or terminal payloads in logs.

## Local milestones

- [ ] Inventory deployed Host Agent capabilities and project catalog integration; distinguish controlled exec from interactive PTY.
- [ ] Define optional metadata/events adapter without SSH credentials, raw terminal input/output or new arbitrary execution capability.
- [ ] Verify authorization, existing recipes and notifications remain unchanged.

Baseline: docs/host-agent.md and packages/host-agent. No code changes or runtime verification. Orb is not the SSH gateway; integration follows canonical steps 02–04.
