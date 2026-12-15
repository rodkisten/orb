# Runner artifacts and checkpoints

See [Runner architecture](runner.md). V2.1 is live and validated; V2.2 checkpoints use a separate SQLite store.

## Immutable patch artifacts

Submit dev-exec-patch with executable and argv. Trusted tooling generates a cumulative binary-safe Git diff against the immutable base using a temporary index, without modifying the workspace index. New, modified and deleted Git-visible files are included; ignored dependencies and reserved paths are excluded. Command logs are separate from patch stdout. Host validates patch structure and paths (no absolute/traversal paths, .git, node_modules, .venv or trusted tooling paths), enforces 8 MiB limit, hashes SHA-256, and atomically publishes the artifact and manifest under artifacts/<job-id>. Empty patches are valid. Failed commands do not expose a patch.

GET /jobs/:id/manifest and /artifact require authentication and existing job. Patch retrieval requires successful job and matching repository/base SHA. Manifest fields: version, jobId, kind=git-patch, repository, baseSha, filename=changes.patch, bytes, sha256, createdAt. Legacy archive support remains (artifact.tar, default 64 MiB); general archive collection is not implemented by the patch task.

```bash
sudo orb-runner submit REPO SHA dev-exec-patch pnpm exec oxfmt .
sudo orb-runner watch JOB
sudo orb-runner manifest JOB
sudo orb-runner artifact JOB > changes.patch
git apply --stat changes.patch
git apply --check changes.patch
```

CLI verifies manifest identity, size and checksum before emitting raw bytes. MCP runner_patch_manifest and runner_patch_read expose metadata and verified Base64 ranges. Range reads are bounded to 16 KiB. Review the complete patch against its exact base before applying; no automatic application or commit.

## Session checkpoints

Session history lists generation, base_sha, bytes, sha256 and timestamps. GET /sessions/:id/patch and runner_session_patch return Base64 chunks plus metadata, offset, nextOffset and hasMore. Pin generation, concatenate decoded bytes, verify size and SHA-256. CLI session patch returns JSON chunks. Rollback creates a new generation; close removes history. See [session limits](runner.md#developer-sessions).

Implementation: artifact-store.mjs, patch-artifact.mjs, patch-generator.mjs, patch-validation.mjs, patch-capture.mjs, dev-exec-patch.mjs, session-checkpoints.mjs, session-restore.mjs, session-transport.mjs. Preparation identity includes runtime release SHA, so a new runtime does not reuse an old registered preparation identity.

Never extract or execute untrusted artifacts on the host. General artifact retention/global quota and physical SQLite compaction are not completed.
