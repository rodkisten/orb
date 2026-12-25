import { statfs } from 'node:fs/promises';

export function resourceLimitsFromEnv(env = process.env) {
  function read(key, fallback, max) {
    const raw = env[key];

    if (raw === undefined) return fallback;

    if (!/^\d+$/.test(raw)) {
      throw new Error(`INVALID_RESOURCE_LIMIT:${key}`);
    }

    const value = Number(raw);

    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
      throw new Error(`INVALID_RESOURCE_LIMIT:${key}`);
    }

    return value;
  }

  const activeSessions = read('ORB_WORKTREE_MAX_ACTIVE', 64, 4096);

  const activeSessionsPerProject = read('ORB_WORKTREE_MAX_PER_PROJECT', 16, 4096);

  if (activeSessionsPerProject > activeSessions) {
    throw new Error('INVALID_RESOURCE_LIMIT:PROJECT_CAPACITY');
  }

  return Object.freeze({
    activeSessions,
    activeSessionsPerProject,
    minimumFreeBytes: read('ORB_WORKTREE_MIN_FREE_GIB', 1, 1024) * 1024 ** 3,
    snapshotEntries: 20000,
    snapshotScanBytes: 512 * 1024 * 1024,
  });
}

export const resourceLimits = resourceLimitsFromEnv();

export async function assertFreeSpace(directory, inspect = statfs) {
  const stat = await inspect(directory, {
    bigint: true,
  });

  const available = BigInt(stat.bavail) * BigInt(stat.bsize);

  if (available < BigInt(resourceLimits.minimumFreeBytes)) {
    throw new Error('WORKTREE_DISK_LOW');
  }

  return available;
}
