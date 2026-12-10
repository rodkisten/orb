# Operação Faxina — Runner storage lifecycle

Status: planned, not implemented. Priority P0. Incident: 2026-12-08.

## Evidence

PhotoIntel recovery build failed with ENOSPC. VPS ext4: 197 GiB total, 187 GiB used, 1.7 GiB available, df 100%; inodes 48%. Conventional Docker cleanup did not solve it.
Rootless daemon runs as orb-runner UID 1001, home /var/lib/orb-runner, DockerRootDir /var/lib/orb-runner/.local/share/docker. Before: 124 images, 1 active, 116.8 GB image size, 95.08 GB estimated reclaimable. Manual image prune -a removed 123 images; Docker reported 116.4 GB reclaimed. Actual df after: 79 GiB used, 111 GiB available, 42%. BuildKit container and volume preserved. RodTUI target/debug 15 GiB and pnpm store 11 GiB were not deleted.

## P0 implementation checklist

- [ ] Audit runner-core preparation, prepared-images SQLite registry, worker lifecycle, admission, BuildKit and registry pull paths. Include digest-only GHCR images and base images, not just prepared tags.
- [ ] Measure statfs available bytes and inodes, image inventory, cache size, last GC outcome. Distinguish dedicated rootless daemon from production daemon.
- [ ] Proposed configurable defaults: normal above 40 GiB; preventive GC below 30 GiB; reject/defer new builds below 10 GiB; critical alert below 5 GiB; image cache budget 20 GiB; retain latest 3 prepared commits per repo where budget permits. Validate configuration and hysteresis; measure actual filesystem delta.
- [ ] LRU based on actual successful image use, not creation date. Deduplicate image IDs/digests; account for shared layers rather than summing nominal sizes.
- [ ] Protect active/queued jobs, pulls, builds, pinned images and base images needed by active work. Coordinate GC with worker leases/admission using shared locking; recheck eligibility before removal. Never force-delete in-use images.
- [ ] Scope deletion to dedicated Runner daemon and managed images. Never prune production Docker, volumes, persistent databases, BuildKit container or arbitrary host files. Report unclassified images conservatively.
- [ ] Reconcile SQLite prepared-image registry against actual image IDs after deletion, on startup and lookup. Missing image becomes cache miss/rebuild, not terminal failure. Handle external manual prune and interrupted GC.
- [ ] Bounded GC after jobs and periodically; serialize, backoff on errors, avoid overlapping runs. Configure dedicated BuildKit GC separately, preserve active cache leases.
- [ ] Admission guard before expensive pulls/builds and after GC; structured disk-pressure reason, retryability, available bytes. Do not kill running jobs to reclaim space.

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

Thresholds and retention are proposed defaults, not yet workload validated. Permanent implementation pending. Keep separate from PhotoIntel recovery PR #265 in rodverse/rodverse. Incident mitigated manually; do not treat this document as deployed functionality.
