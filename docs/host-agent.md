# Orb Host Agent

The Host Agent is the trusted complement to the isolated Orb Runner. Runner remains for untrusted container execution; Host Agent intentionally updates and builds real VPS checkouts.

## Boundary

- runs as `rod`, never root;
- binds only to `127.0.0.1:8790`;
- fixed project allowlist and fixed recipes, never arbitrary shell;
- refuses dirty trees and verifies GitHub origin;\n- fast-forwards clean behind checkouts; clean ahead/diverged checkouts are preserved under `refs/orb-host/backups/<project>/...` before resetting to the configured remote branch;
- serializes host jobs;
- requires its own Bearer token.

## Recipes

`update`, `verify`, `build`, `typecheck`, `prettier`, `oxlint`, `oxfmt` (`oxformat` alias), `cargo`, `go`, `npm`, `pnpm`.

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
