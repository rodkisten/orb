import {
  measureStorage,
  planImageGc,
  storagePressure,
} from "./storage-policy.mjs";
import { preparedImageRepository } from "./buildkit.mjs";

function reconcile(registry, images) {
  const present = new Set(images.map((image) => image.Id));

  for (const row of registry.list()) {
    if (row.image.startsWith("sha256:") && !present.has(row.image))
      registry.invalidateLocal(row.repository, row.sha, row.image);
  }
}

function queuedImages(queue, registry, prefix) {
  return queue.pendingCommits().flatMap(({ repository, sha }) => {
    const tag = preparedImageRepository(prefix, repository) + ":" + sha;

    try {
      return [tag, registry.resolve(repository, sha)];
    } catch (error) {
      if (error.message !== "Commit image not prepared") throw error;

      return [tag];
    }
  });
}

export function createStorageCollector({
  config,
  path,
  docker,
  registry,
  queue,
  pinned,
  prefix,
  repositories,
  measure = () => measureStorage(path),
  now = Date.now,
}) {
  let outcome;
  let recovering = false;
  let deleting = false;

  return {
    measure,
    get outcome() {
      return outcome;
    },
    get deleting() {
      return deleting;
    },
    async collect() {
      const before = measure();

      let removed = 0;
      let errors = 0;
      let inventory;
      let candidates = [];
      let stage = "daemon";

      try {
        await docker.assertDaemon();
        stage = "inventory";
        inventory = await docker.inventory();

        if (!config.dryRun) reconcile(registry, inventory.images);

        if (storagePressure(before, config) !== "normal") recovering = true;

        const pressure = recovering;

        if (pressure || inventory.imageBytes > config.budgetBytes) {
          stage = "idle-check";
          await docker.assertIdle();
          deleting = !config.dryRun;
          stage = "collection";
          candidates = planImageGc({
            ...inventory,
            rows: registry.list(),
            pinned,
            queued: queuedImages(queue, registry, prefix),
            prefix,
            repositories,
            retain: config.retain,
          });

          const deadline = now() + 30000;

          let checkedRetentionBoundary = false;

          for (const candidate of candidates) {
            if (config.dryRun || now() >= deadline || removed + errors >= 64)
              break;

            if (candidate.retained && !checkedRetentionBoundary) {
              checkedRetentionBoundary = true;

              const disk = measure();

              inventory.imageBytes = await docker.imageUsage();

              if (
                inventory.imageBytes <= config.budgetBytes &&
                (!pressure || disk.availableBytes >= config.targetBytes) &&
                disk.availableInodes >= config.minimumInodes
              )
                break;
            }
            // Re-read queued references; cancellation may change the queue.
            const queued = new Set(queuedImages(queue, registry, prefix));

            if (
              queued.has(candidate.id) ||
              candidate.refs.some((ref) => queued.has(ref))
            )
              continue;

            try {
              if (await docker.remove(candidate)) removed++;
            } catch {
              errors++;
            }

            const disk = measure();
            // Use the daemon's shared-layer accounting, not a sum of nominal image sizes.
            if (
              (removed + errors) % 8 === 0 ||
              (pressure && disk.availableBytes >= config.targetBytes)
            ) {
              inventory.imageBytes = await docker.imageUsage();

              if (
                inventory.imageBytes <= config.budgetBytes &&
                (!pressure || disk.availableBytes >= config.targetBytes) &&
                disk.availableInodes >= config.minimumInodes
              )
                break;
            }
          }

          if (removed || errors) {
            inventory = await docker.inventory();
            reconcile(registry, inventory.images);
          }
        }

        const after = measure();

        if (
          after.availableBytes >= config.targetBytes &&
          after.availableInodes >= config.minimumInodes
        )
          recovering = false;

        const targetMet =
          inventory.imageBytes <= config.budgetBytes &&
          (!pressure || after.availableBytes >= config.targetBytes) &&
          after.availableInodes >= config.minimumInodes;

        outcome = {
          status: config.dryRun
            ? "dry_run"
            : errors || !targetMet
              ? "partial"
              : "completed",
          targetMet,
          at: now(),
          removed,
          errors,
          candidates: candidates.length,
          imageBytes: inventory.imageBytes,
          remainingImages: inventory.images.length,
          reclaimedBytes: after.availableBytes - before.availableBytes,
          ...after,
        };
      } catch {
        outcome = {
          status: "failed",
          stage,
          at: now(),
          removed,
          errors: errors + 1,
          ...measure(),
        };
      } finally {
        deleting = false;
      }

      return outcome;
    },
  };
}

// Shared lease covers checkout, pull, build and execution. Once maintenance is
// due, no new leases start until every active worker has finished.
export function createStorageGate({
  collector,
  config,
  now = Date.now,
  report = () => {},
}) {
  let active = 0;
  let maintenance;
  let next = 0;
  let wasPressured = false;
  let failures = 0;
  let stopping = false;

  const disk = () => collector.measure();

  return {
    async run(tick) {
      if (stopping || maintenance) return false;

      const time = now();
      const pressured = storagePressure(disk(), config) !== "normal";

      if (pressured && !wasPressured) next = time;

      wasPressured = pressured;

      if (time >= next) {
        if (active) return false;

        maintenance = collector.collect();

        try {
          const result = await maintenance;

          report(result);
          wasPressured = storagePressure(disk(), config) !== "normal";
          failures =
            result?.status === "failed" ? Math.min(failures + 1, 5) : 0;

          const interval = wasPressured
            ? Math.min(config.intervalMs, 10000)
            : config.intervalMs;

          next = now() + Math.min(interval * 2 ** failures, 300000);
        } finally {
          maintenance = undefined;
        }

        return false;
      }

      active++;

      try {
        return await tick();
      } finally {
        active--;
      }
    },
    get collecting() {
      return Boolean(maintenance);
    },
    get admissionBlocked() {
      return Boolean(collector.deleting);
    },
    assertCapacity() {
      const current = disk();

      if (storagePressure(current, config) === "blocked")
        throw Object.assign(new Error("Runner disk pressure"), {
          storage: current,
        });
    },
    status() {
      const current = disk();

      return {
        ...current,
        pressure: storagePressure(current, config),
        critical: current.availableBytes < config.criticalBytes,
        budgetBytes: config.budgetBytes,
        collecting: Boolean(maintenance),
        lastGc: collector.outcome ?? null,
      };
    },
    async stop() {
      stopping = true;
      await maintenance;
    },
  };
}
