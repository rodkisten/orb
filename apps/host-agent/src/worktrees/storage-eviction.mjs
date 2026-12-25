import { lstat, readdir, realpath, rm, statfs } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

export async function storageUsage(directory) {
  const stat = await statfs(directory);

  if (stat.blocks <= 0) {
    throw new Error('INVALID_STORAGE_CAPACITY');
  }

  return {
    availableBytes: stat.bavail * stat.bsize,
    pressurePercent: ((stat.blocks - stat.bavail) / stat.blocks) * 100,
  };
}

async function isDirectory(path) {
  const info = await lstat(path);

  return info.isDirectory() && !info.isSymbolicLink();
}

export async function discoverDependencies(directory, runGit, limit = 1000) {
  const pending = [directory];
  const candidates = [];
  let scanned = 0;

  while (pending.length) {
    const parent = pending.pop();

    for (const entry of await readdir(parent, {
      withFileTypes: true,
    })) {
      scanned += 1;

      if (scanned > 100000) {
        throw new Error('STORAGE_SCAN_LIMIT');
      }

      if (!entry.isDirectory()) continue;
      if (entry.name === '.git') continue;

      const path = join(parent, entry.name);

      if (entry.name === 'node_modules') {
        if (candidates.length >= limit) {
          throw new Error('STORAGE_DEPENDENCY_LIMIT');
        }

        if (await isSafeDependency(directory, path, runGit)) {
          candidates.push(path);
        }

        continue;
      }

      pending.push(path);
    }
  }

  return candidates.sort();
}

export async function isSafeDependency(directory, path, runGit) {
  const name = relative(directory, path);

  if (
    !name ||
    name === '..' ||
    name.startsWith('..' + sep) ||
    name.split(sep).at(-1) !== 'node_modules'
  ) {
    return false;
  }

  if (!(await isDirectory(path))) return false;
  if ((await realpath(path)) !== path) return false;

  const tracked = await runGit(directory, ['ls-files', '-z', '--', name]);

  if (tracked.length > 0) return false;

  const ignored = await runGit(directory, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
    '--',
    name,
  ]);

  return ignored.split('\0').includes(name + '/');
}

export async function evictDependencies({ directory, runGit, candidates, verify }) {
  const before = await storageUsage(directory);
  const removed = [];

  for (const path of candidates) {
    if (!(await verify())) break;

    if (!(await isSafeDependency(directory, path, runGit))) {
      continue;
    }

    await rm(path, {
      recursive: true,
      force: false,
    });

    removed.push(relative(directory, path));
  }

  const after = await storageUsage(directory);

  return {
    removed,
    recoveredBytes: Math.max(0, after.availableBytes - before.availableBytes),
  };
}
