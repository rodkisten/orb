# Operação Faxina — Runner storage lifecycle

Status: P0 runtime implementation, pending live administrative activation and VPS verification. Incidents: 2026-12-08 and 2026-12-11.

## Evidence

PhotoIntel recovery build failed with ENOSPC. VPS ext4: 197 GiB total, 187 GiB used, 1.7 GiB available, df 100%; inodes 48%. Conventional Docker cleanup did not solve it.
Rootless daemon runs as orb-runner UID 1001, home /var/lib/orb-runner, DockerRootDir /var/lib/orb-runner/.local/share/docker. Before: 124 images, 1 active, 116.8 GB image size, 95.08 GB estimated reclaimable. Manual image prune -a removed 123 images; Docker reported 116.4 GB reclaimed. Actual df after: 79 GiB used, 111 GiB available, 42%. BuildKit container and volume preserved. RodTUI target/debug 15 GiB and pnpm store 11 GiB were not deleted.

## P0 implementation checklist

- [x] Audit runner-core preparation, prepared-images SQLite registry, worker lifecycle, admission, BuildKit and registry pull paths. Include digest-only GHCR images and base images, not just prepared tags.
- [x] Measure statfs available bytes and inodes, image inventory, cache size, last GC outcome. Distinguish dedicated rootless daemon from production daemon.
- [x] Proposed configurable defaults: normal above 40 GiB; preventive GC below 30 GiB; reject/defer new builds below 10 GiB; critical alert below 5 GiB; image cache budget 20 GiB; retain latest 3 prepared commits per repo where budget permits. Validate configuration and hysteresis; measure actual filesystem delta.
- [x] LRU based on actual successful image use, not creation date. Deduplicate image IDs/digests; account for shared layers rather than summing nominal sizes.
- [x] Protect active/queued jobs, pulls, builds, pinned images and base images needed by active work. Coordinate GC with worker leases/admission using shared locking; recheck eligibility before removal. Never force-delete in-use images.
- [x] Scope deletion to dedicated Runner daemon and managed images. Never prune production Docker, volumes, persistent databases, BuildKit container or arbitrary host files. Report unclassified images conservatively.
- [x] Reconcile SQLite prepared-image registry against actual image IDs after deletion, on startup and lookup. Missing image becomes cache miss/rebuild, not terminal failure. Handle external manual prune and interrupted GC.
- [x] Bounded GC after jobs and periodically; serialize, backoff on errors, avoid overlapping runs. Configure dedicated BuildKit GC separately, preserve active cache leases.
- [x] Admission guard before expensive pulls/builds and after GC; structured disk-pressure reason, retryability, available bytes. Do not kill running jobs to reclaim space.

## P1 operations

- [ ] CLI: orb disk, orb gc --dry-run (default), orb gc --apply (explicit); JSON and human output via Rodlog/RodTUI. Show candidates, protection reasons, estimated vs actual reclaimed space.
- [ ] Notify alerts with host, daemon scope, thresholds, free space, GC outcome, deduplication and recovery notification. No secret values in logs.
- [ ] Expose metrics/status via Orb API and narrowly scoped Host Agent recipes.
- [ ] Document emergency runbook, configuration, migration, manual override and rollback.
- [ ] Separate opt-in maintenance for RodTUI target and pnpm stores; never include in default Runner GC.

## Acceptance and rollout

- [ ] Unit tests: LRU, shared IDs, thresholds, stale registry, pinned/active images, dry-run, errors, concurrency.
- [ ] Isolated Docker integration tests: concurrent jobs, external prune, rebuild on cache miss, interrupted GC, low disk admission, volume preservation.
- [ ] Verify no production daemon commands or volume prune. Run VPS typecheck and relevant tests.
- [ ] Roll out dry-run telemetry first, then enable bounded GC. Preserve rollback release. Verify bounded disk usage across repeated jobs without rebuild storms.

## Emergency runbook

Pause admission and wait for jobs to finish before manual cleanup. Inspect the dedicated daemon using sudo -H -u orb-runner with XDG_RUNTIME_DIR=/run/user/1001 and DOCKER_HOST=unix:///run/user/1001/docker.sock. Check docker system df and docker ps; emergency image prune -a removes unused images and may require rebuilding. Never use volume prune. Check df -h / afterward and reconcile registry. Resume admission only after verification.

## Dependencies and decisions

Thresholds and retention are configurable defaults, not yet workload validated on the VPS. The collector implementation is separate from deployment. Keep separate from PhotoIntel recovery PR #265 in rodverse/rodverse. Incident mitigated manually; do not treat this document as deployed functionality.


## 2026-12-11 — automatic storage lifecycle

The service now runs a shared storage maintenance lease at startup and periodically
(default 60 seconds). Low-space transitions request maintenance before another job
can begin. Existing preparation, pull and execution leases are allowed to finish;
new job admission receives a retryable 503 only during deletion, and existing
idempotency keys remain readable. If space remains below 10 GiB or inode headroom
is exhausted, preparation is rejected with a retryable `disk_full` result instead
of launching Docker work. The worker does not force-cancel active jobs.

The collector validates the dedicated daemon identity and its storage root,
requires an idle configured builder, protects all container image IDs (including
stopped containers), configured base image digests and queued job mappings. Only
recognized prepared commit tags or digest references in the runner repository
namespace, or local IDs with registry evidence, are candidates. Unknown images
and references are not removed. It never uses force, volume prune, system prune,
or raw containerd deletion. External administrative operations on this daemon
must honor the service lifecycle lock.

Image usage is the daemon-wide, shared-layer image total, not the sum of individual
nominal sizes. Candidates are deduplicated by image ID and sorted by persisted
last successful image readiness, with recent commits preferred as space permits.
Missing local registry entries become cache misses; remote immutable digest
mappings are retained for on-demand repull. The GC runs in bounded batches with
retry backoff, rechecks disk space and reconciles local mappings after removal.
The configured BuildKit builder has its own 8 GB cache ceiling and 10 GB minimum
free space policy (`deploy/runner/buildkitd.toml`); the image GC does not prune
BuildKit volumes or rewrite the builder configuration.

Defaults (GiB): target free 40, start reclaiming below 30, reject new preparations
below 10, critical below 5, image budget 20, prefer latest three images per
repository. The budget is soft: protected and unclassified images cannot be
deleted to enforce it. If the collector cannot reclaim sufficient space, inspect
its bounded outcome rather than deleting storage directories.

Authenticated `/info` now reports storage, inode headroom, pressure, critical
state, and last GC outcome (including actual filesystem bytes reclaimed).
Structured outcomes are also written to the service journal. The CLI and external
alert routing stay P1. Setting `ORB_RUNNER_GC_DRY_RUN=1` disables deletion and
registry mutation during maintenance; all capacity protections remain active.

Deploy via the existing root-owned administrative supervisor; an unprivileged
Host Agent request does not activate a release. Rollback uses the existing
previous immutable runtime release; the new SQLite usage table is additive.
Verify live release SHA, rootless inventory, reclaimed disk space, and an
isolated typecheck after activation. No permanent recovery claim until those
checks pass.
