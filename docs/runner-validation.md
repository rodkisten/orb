# Runner operational validation

Current evidence as of 2026-12-15. Historical implementation notes are available in Git history; this page records verified outcomes rather than obsolete pending deployment instructions.

| Release             | Evidence                                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------------------- |
| Host Agent 759c22b  | 158 host tests; installed policy smoke 11/11; self-update healthy, workflow 49559458794                         |
| Runner V1 8fb832e   | 197 runner + 15 supervisor + 4 CLI tests; five real Docker jobs passed                                          |
| Runner V2.1 421a9a9 | 235 runner tests; real multi-file binary patch, empty patch and failed command checks                           |
| Runner V2.2 2c94116 | 379 runner tests, 9 CLI tests, API typecheck, authenticated HTTP/drain integration, three real session commands |

## V1

Node v24.24.0, pnpm 12.22.0, workspace API typecheck succeeded. Isolation probe verified UID/GID 10001, zero effective capabilities, NoNewPrivs=1, no Docker socket, no matching secret environment keys and /scratch cwd. All five jobs reported cleanupConfirmed.

## V2.1

Multi-file job 5b219b3e-9552-4b43-9491-d1456f449a95: 2375-byte patch, SHA-256 8de4fdf5414cbe1178f14288699a67c1ea8b80fbffd8bb43b0502d967d41c0d2; modified/deleted/new text and binary files; git apply --check passed; host unchanged. Empty job 05d5da74-8b8a-44bf-a948-e0315cfc8eb1 produced zero bytes. Failed job 4b92f3b3-6078-4c4a-9751-6e911588381b exited 17; manifest/artifact unavailable. Production 49582931570, CI 49582725108, supervisor 49582725054 and Maintenance 49582725997 passed.

## V2.2

Supervisor completed 2c94116be140def80f019c475c563301bcd4e263 at 23:00:55 UTC. Session 7325cfd1-1c66-48fa-8f9a-2c977935b4e4:

- Initial submission returned 503 during active GC; retry after collection succeeded. Exact initial error body was not captured.
- Job a86a1c07-7604-4b0c-a46c-cd926411cb66: created file, generation 1, 250 bytes, 399 ms container duration.
- Job 03e40fe2-05c7-40df-b823-42827f985830: restored and modified file, generation 2, 273 bytes, 357 ms.
- Rollback to generation 1 created generation 3 with identical SHA-256.
- Job 76922a58-cf4a-4e47-8674-c860d70c7b4e: verified rollback content, generation 4, 250 bytes, 328 ms.
- All three jobs succeeded and confirmed cleanup. Session closed; service active; storage normal, about 54.4 GiB free.

[Production](https://github.com/rodkisten/orb/actions/runs/49669105409), [CI](https://github.com/rodkisten/orb/actions/runs/49668927068) and [supervisor](https://github.com/rodkisten/orb/actions/runs/49668927017) passed. [Maintenance](https://github.com/rodkisten/orb/actions/runs/49668927805) failed for this release; a later main commit f945dfb passed Maintenance but its Production run failed. Do not infer the cause or declare the later deploy healthy.

## MCP audit

Direct MCP verification against live release 2c94116 passed: all eight session tools, both patch retrieval tools and dev-exec submission. Session 74650e4a-34f8-43a6-b629-540a7238a2b4 completed two commands, restored a checkpoint, rolled back and closed. Session 9a1ba04d-ac22-4135-8ff0-b138c35ddff0 preserved generation 1 after exit 17, restored the original file with identical SHA-256 at generation 2, and canceled job 0d907097-99d7-4cfc-8017-62c99e0d0c18 with exit 137, confirmed cleanup and unchanged checkpoint generation 2. The session was then closed. Concurrent submission returned HTTP 500 rather than 409; a correction was published in 4a04e11; runtime activation remains pending.

## Remaining gates

Abrupt restart/orphan recovery, physical checkpoint storage maintenance, cancellation/publication race, transient 503 UX, non-Node profile patch/session compatibility. No automatic patch application or commit. Keep existing isolation and administrative boundaries.
