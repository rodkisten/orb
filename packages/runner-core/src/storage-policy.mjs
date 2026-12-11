import { statfsSync } from "node:fs";
import { repositoryInScope } from "./repository-policy.mjs";

const GiB = 1024 ** 3;
const imageId = /^sha256:[a-f0-9]{64}$/;
const commitTag = /:[a-f0-9]{40}$/;
const digestRef = /@sha256:[a-f0-9]{64}$/;

function integer(env, key, fallback, min, max) {
  const value = Number(env[key] ?? fallback);

  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error("Invalid runner storage configuration: " + key);

  return value;
}

export function readStorageConfig(env) {
  if (
    env.ORB_RUNNER_GC_DRY_RUN !== undefined &&
    !["0", "1"].includes(env.ORB_RUNNER_GC_DRY_RUN)
  )
    throw new Error("Invalid runner GC mode");

  const config = {
    targetBytes:
      integer(env, "ORB_RUNNER_STORAGE_TARGET_GIB", 40, 1, 100000) * GiB,
    triggerBytes:
      integer(env, "ORB_RUNNER_STORAGE_TRIGGER_GIB", 30, 1, 100000) * GiB,
    minimumBytes:
      integer(env, "ORB_RUNNER_STORAGE_MIN_GIB", 10, 1, 100000) * GiB,
    criticalBytes:
      integer(env, "ORB_RUNNER_STORAGE_CRITICAL_GIB", 5, 1, 100000) * GiB,
    budgetBytes:
      integer(env, "ORB_RUNNER_IMAGE_BUDGET_GIB", 20, 1, 100000) * GiB,
    retain: integer(env, "ORB_RUNNER_IMAGE_RETAIN", 3, 0, 20),
    intervalMs:
      integer(env, "ORB_RUNNER_GC_INTERVAL_SECONDS", 60, 10, 3600) * 1000,
    minimumInodes: integer(
      env,
      "ORB_RUNNER_STORAGE_MIN_INODES",
      10000,
      1,
      10000000,
    ),
    dryRun: env.ORB_RUNNER_GC_DRY_RUN === "1",
  };

  if (!(
    config.criticalBytes < config.minimumBytes &&
    config.minimumBytes < config.triggerBytes &&
    config.triggerBytes < config.targetBytes
  ))
    throw new Error("Invalid runner storage thresholds");

  return config;
}

export function measureStorage(path) {
  const stats = statfsSync(path);

  return {
    availableBytes: stats.bavail * stats.bsize,
    availableInodes: stats.ffree,
  };
}

export function storagePressure(disk, config) {
  if (
    disk.availableInodes < config.minimumInodes ||
    disk.availableBytes < config.minimumBytes
  )
    return "blocked";

  return disk.availableBytes < config.triggerBytes ? "pressure" : "normal";
}

export function managedImageRef(ref, prefix, repositories) {
  if (!commitTag.test(ref) && !digestRef.test(ref)) return false;

  const name = ref.replace(commitTag, "").replace(digestRef, "");
  const namespace = prefix.replace(/\/+$/, "").toLowerCase();

  if (!name.startsWith(namespace + "/")) return false;

  const suffix = name.slice(namespace.length + 1);
  // Only immutable, known base-image references are eligible; mutable aliases
  // and every configured active base digest remain protected.
  if (/^(?:orb-)?runner-base-(?:node|typescript|rust|python|npm)$/.test(suffix))
    return true;

  if (/^(?:orb-)?runner-base-/.test(suffix)) return false;

  const repository = suffix.includes("/")
    ? suffix
    : namespace.split("/").at(-1) + "/" + suffix;

  return repositoryInScope(repository, repositories);
}

export function imageReferences(image) {
  return [
    ...new Set([...(image.RepoTags ?? []), ...(image.RepoDigests ?? [])]),
  ].filter((ref) => !ref.includes("<none>"));
}

function registryKeys(image, rows) {
  const refs = new Set([image.Id, ...imageReferences(image)]);

  return rows.filter((row) => refs.has(row.image));
}

function retainedKeys(rows, count) {
  const latest = new Map();
  const retained = new Set();

  for (const row of [...rows].sort((a, b) => b.last_used - a.last_used)) {
    const used = latest.get(row.repository) ?? new Set();

    if (used.has(row.image)) continue;

    if (used.size < count) retained.add(row.image);

    used.add(row.image);
    latest.set(row.repository, used);
  }

  return retained;
}

// Image IDs are unique; nominal per-image sizes are deliberately not summed.
// The daemon-wide shared-layer image total is measured separately.
export function planImageGc({
  images,
  rows,
  pinned,
  queued,
  used,
  prefix,
  repositories,
  retain,
}) {
  const present = new Set(
    images.flatMap((image) => [image.Id, ...imageReferences(image)]),
  );
  const preferred = retainedKeys(
    rows.filter((row) => present.has(row.image)),
    retain,
  );
  const hardPins = new Set([...pinned, ...queued, ...used]);
  const seen = new Set();

  return images
    .flatMap((image) => {
      if (!imageId.test(image.Id)) throw new Error("Invalid image inventory");

      if (seen.has(image.Id)) return [];

      seen.add(image.Id);

      const refs = imageReferences(image);
      const matches = registryKeys(image, rows);

      if (hardPins.has(image.Id) || refs.some((ref) => hardPins.has(ref)))
        return [];

      if (
        refs.some(
          (ref) =>
            !managedImageRef(ref, prefix, repositories) &&
            !matches.some((row) => row.image === ref),
        )
      )
        return [];

      if (!refs.length && !matches.length) return [];

      return [
        {
          id: image.Id,
          refs,
          retained:
            preferred.has(image.Id) || refs.some((ref) => preferred.has(ref)),
          lastUsed: Math.max(0, ...matches.map((row) => row.last_used)),
        },
      ];
    })
    .sort(
      (a, b) =>
        Number(a.retained) - Number(b.retained) ||
        a.lastUsed - b.lastUsed ||
        a.id.localeCompare(b.id),
    );
}
