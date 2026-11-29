# Orb Host Agent

The Host Agent is the trusted complement to the isolated Orb Runner. Runner remains for untrusted container execution; Host Agent intentionally updates and builds real VPS checkouts.

## Boundary

- runs as `rod`, never root;
- binds only to `127.0.0.1:8790`;
- fixed project allowlist and fixed recipes, never arbitrary shell;
- refuses dirty trees and verifies GitHub origin;
- fast-forwards clean behind checkouts; clean ahead/diverged checkouts are preserved under `refs/orb-host/backups/<project>/...` before resetting to the configured remote branch;
- serializes host jobs;
- requires its own Bearer [REDACTED]

## Recipes

`update`, `verify`, `build`, `typecheck`, `prettier`, `oxlint`, `oxfmt` (`oxformat` alias), `cargo`, `go`, `npm`, `pnpm`, `self-update`.

The generic `build` recipe verifies first and builds only after checks/tests pass.

## Infisical

A project may set `env.provider` to `infisical` with `projectId`, `environment`, `path`, and optional self-hosted `domain`. Commands are launched through `infisical run`; no generated `.env` is written.

## Verified outputs

Successful runs write `~/.local/share/orb-host-agent/verified/<project>.json`.

Build outputs live in `~/.local/share/orb-host-agent/releases/<project>/<sha>/`, with `current` atomically pointing at the latest successful release. Node build directories/package bins, Rust release executables, configured artifacts and Go `cmd/*` binaries are supported. The checkout itself stays on the verified SHA.

## Terminal

The agent tries tmux broadcast first. Without tmux it spools notifications and the installed Zsh `precmd` hook prints them before the next prompt.

## Install

`sudo bash deploy/host-agent/upgrade.sh`

Projects: `/etc/orb-host-agent.projects.json`. Bootstrap/config: `/etc/orb-host-agent.env`.

## Self-update

After the initial root install, the `self-update` recipe can refresh Host Agent application code without granting arbitrary sudo. The sudo rule allows only `/usr/local/sbin/orb-host-agent-refresh`.

The root-owned helper requires the checkout to be clean and exactly at `origin/main`, copies only Host Agent JavaScript/package metadata that later executes as `rod`, and schedules a service restart after the job can persist its result. It does not execute checkout scripts as root and it does not replace the systemd unit or sudoers policy during self-update.


## User-service runtime

The Host Agent runs as a lingering **systemd user service** for `rod`. The unit keeps `NoNewPrivileges=true`; self-update never invokes sudo.

Runtime code is versioned under:

`~/.local/share/orb-host-agent/runtime/<sha>`

and `runtime/current` moves atomically after the checkout is verified clean and equal to `origin/main`. The user-owned updater then schedules a user-service restart through `systemd-run --user`.

The one-time root migration enables linger, moves configuration to `~/.config/orb-host-agent`, preserves the existing bearer token, disables the old system service, and removes the previous sudo helper.
