# Orb Plugin Platform — RFC 001

Status: proposed. Target: Orb Plugin Protocol (OPP) v1.

## Goals

One Rust/Clap entrypoint for native commands and independent executable plugins. Language and framework agnostic core; no duplicated CLI declarations for supported adapters. Plugins remain usable standalone. Preserve interactive terminals, streams and exit codes.

## UX

```sh
orb ls
orb ls --all --json
orb watch
orb rodtui spinner --text "Loading"
orb rodlog parse build.log
orb plugins ls
orb plugins search
orb plugins install rodtui@1.2.0
orb plugins link /path/to/executable
orb plugins outdated
orb plugins update --all
orb plugins pin rodtui@1.2.0
orb plugins rollback rodtui
orb plugins remove rodtui
orb plugins doctor
orb completion zsh
orb config validate
orb config resolve
orb config explain
orb config schema
orb config init
```

Native names are reserved. Plugin names are unique and explicit; collisions fail with diagnostics. No implicit PATH execution.

## Protocol

Executable discovery: `<entrypoint> __orb manifest` emits one UTF-8 JSON object on stdout, diagnostics on stderr, nonzero on failure. Optional reserved operations: complete, version, health, capabilities, config-schema. Completion request is a single JSON object on stdin with protocol, method, args, cursor and prefix; response contains items with value, description and optional kind. No shell interpolation. Bound response size, timeout and concurrency. Cache manifest by executable identity/version/hash; never execute discovery on every shell startup. Explicit trust before discovery of unknown executable.

Example generated manifest:

```json
{
  "apiVersion": "orb.dev/v1",
  "kind": "Plugin",
  "name": "rodtui",
  "version": "1.2.0",
  "description": "Terminal UI toolkit",
  "entrypoint": "bin/orb-rodtui",
  "compatibility": { "protocol": 1, "orb": ">=0.9.0" },
  "commands": [
    {
      "name": "spinner",
      "description": "Render a spinner",
      "args": [
        {
          "name": "text",
          "long": "text",
          "short": "t",
          "type": "string",
          "required": true
        },
        {
          "name": "style",
          "long": "style",
          "type": "enum",
          "values": ["dots", "pulse", "orbit"],
          "default": "dots"
        }
      ]
    }
  ],
  "capabilities": ["completion"]
}
```

Define recursive commands, aliases, positional index, long/short options, arity, repeatability, actions, required/default, enum/range, conflicts/requires, hidden/deprecated and descriptions. Distinguish missing defaults from null; never serialize secrets. Unsupported semantics explicitly marked delegated. Version protocol independently of plugin releases. Reject unsupported major versions and invalid identifiers; define additive evolution policy. JSON Schema Draft 2020-12, strict known fields plus explicit extension namespace. Separate distribution metadata (platform, artifact, digest, signature) from command metadata.

## Runtime

Use Clap CommandFactory for native commands and Builder API (string feature) for dynamic commands. Build recursively from validated manifest. Generate help and static completion; dynamic completion via bounded protocol request, cached where appropriate. Modes: declarative (validate supported metadata), discovery (generate/cache manifest), passthrough (forward opaque argv). Discovery is a metadata source, not a mutually exclusive execution mode. Preserve original OS argv including --, non-UTF8 where platform permits, and ordering; plugin remains final authority for defaults and custom validation. Do not reconstruct argv from ArgMatches. Preserve stdin/stdout/stderr, TTY, signals, exit status; Unix exec when suitable, Windows spawn/wait with signal handling. No shell intermediary. Never elevate privileges automatically.

## Adapters / SDK

Optional thin adapters expose reserved discovery operations from existing CLI trees. Rust Clap CommandFactory; Go Cobra Commands/Flags/PersistentFlags; TypeScript Commander commands/options/registeredArguments; Python Click Group/Command and Typer's Click conversion. Future Clipanion, oclif, Yargs, argparse, Picocli, Thor. Framework-specific features not representable must be reported, not silently guessed. Export manifests at release time and compare against live discovery. SDK API examples are provisional. SDKs must not be required for protocol compliance. Initial real integrations: RodTUI and Rodlog. Import existing tools via help/completion heuristics only as experimental, reviewable metadata; passthrough fallback.

## Distribution and updates

Registry index at proposed https://orb.migos.club/registry/v1, R2 artifacts, GitHub Actions releases. Platform/architecture selection; immutable artifacts, SHA-256 and signed metadata with trusted key rotation. Verify before extraction or execution. Reject path traversal, symlink escapes and oversized archives. Atomic activation, previous version rollback, pins, lockfile, concurrent update lock, no automatic execution of newly downloaded untrusted code. Local link for development. XDG config/data/cache and platform equivalents. Store manifest cache separately from installed artifacts. Update checks opt-in or bounded; offline execution works.

## Configuration

Public versioned schemas /schemas/config/v1.json and /schemas/plugin/v1.json. Existing .orb.yml version: 1 and extends: orb:typescript/pnpm remain compatible. Audit current parser first; use one authoritative model per contract and generate derived schema/types, with drift tests. Resolve preset inheritance, detect cycles, merge documented overrides, validate resolved config, explain provenance. Notifications grouping (5s), live activity thresholds and worktree policy are separate feature integrations, not existing fields. Host-enforced security limits cannot be overridden by repository config.

## Security

Plugins are arbitrary code with user privileges, not a sandbox. Explicit installation trust, reserved names, sanitized environment, no implicit token inheritance, no root escalation. Permissions declarations are advisory unless enforced by OS isolation. Redact secrets in logs and metadata. Completion/discovery are execution and require trust. Verify registry signatures and artifact integrity; distinguish authenticity from checksums. No telemetry by default.

## Implementation plan

- [ ] Audit existing CLI, config parser, release workflows and worktree constraints.
- [ ] OPP v1 schema, fixtures, compatibility and validation.
- [ ] Dynamic Clap builder, dispatch, help, ls, passthrough.
- [ ] Plugin manager: link/install/list/remove/doctor, lockfile and cache.
- [ ] Static and dynamic completions: Zsh first, Bash/Fish/PowerShell next.
- [ ] Rust adapter and RodTUI integration.
- [ ] Go Cobra adapter and Rodlog integration.
- [ ] TypeScript Commander adapter.
- [ ] Python Click/Typer adapter.
- [ ] Registry, signed releases, atomic updates, pins and rollback.
- [ ] Config schema and CLI validate/resolve/explain/init.
- [ ] Documentation, examples, conformance suite and migration guide.
- [ ] VPS typecheck, Rust checks, integration tests and release verification.

## Acceptance criteria

Existing orb watch remains compatible. Install/link a Rust and Go plugin, then invoke both via Orb with native help and static/dynamic completion. TS and Python fixtures produce equivalent normalized metadata. Unknown flags and enum errors are handled according to declared mode. Verify nested commands, aliases, defaults, repeated/positional args, --, Unicode, pipes, interactive TTY, cancellation and exit codes. Malformed/oversized manifests and hanging completion processes fail safely. Registry tests cover invalid signatures, wrong architecture, malicious archives, interrupted updates and rollback. No framework dependencies in core. No secret leakage. Existing .orb.yml works unchanged. CI schema drift and cross-language conformance tests pass.

## Non-goals / open decisions

No in-process native ABI or mandatory WASM sandbox in v1. No arbitrary code inference from binaries. No automatic plugin execution from repository config. Decide registry authentication, signing trust root, exact SDK package names and compatibility matrix during implementation. Worktree cleanup and Notify integration remain separate workstreams. This RFC is a design proposal, not a claim of implemented features.
