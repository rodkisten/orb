import { statfs } from 'node:fs/promises';

export const resourceLimits = Object.freeze({
  activeSessions: 64,
  activeSessionsPerProject: 16,
  minimumFreeBytes: 1024 * 1024 * 1024,
  snapshotEntries: 20000,
  snapshotScanBytes: 512 * 1024 * 1024,
});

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
