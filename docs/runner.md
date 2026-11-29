# Orb Runner

The runner contract accepts an allowlisted repository, immutable commit SHA and fixed task. It does not accept shell strings or arbitrary arguments.

## Execution boundary

A future VPS executor must enforce the plan with a disposable non-root container, no network during execution, read-only root filesystem, no Docker socket, no host credentials, bounded writable workspace, CPU/memory/PID limits, deadline and bounded output. Source acquisition and dependency preparation must be separate from execution, with credentials removed before untrusted code runs. Repository scripts are untrusted even when the task name is fixed.

The current package only constructs plans. It does not start containers, expose HTTP endpoints or provision infrastructure. The executor must fail closed when any isolation requirement cannot be enforced.

## Lifecycle

Queued → preparing → running → succeeded / failed / timed_out / canceled. Persist operation IDs and bounded logs before adding remote execution.
