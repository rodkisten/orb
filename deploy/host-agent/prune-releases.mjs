import { readdir, lstat, realpath, rm } from "node:fs/promises";
import { join, dirname, basename } from "node:path";
import { pathToFileURL } from "node:url";

export async function pruneReleases(root, active, previous, keep = 5) {
  root = await realpath(root);
  const protectedPaths = new Set();
  for (const path of [active, previous, join(root, "current")]) {
    const resolved = await realpath(path);
    if (
      dirname(resolved) !== root ||
      !/^[a-f0-9]{40}$/.test(basename(resolved))
    ) {
      throw new Error("Invalid protected release");
    }
    protectedPaths.add(resolved);
  }
  const releases = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^[a-f0-9]{40}$/.test(entry.name)) continue;
    const path = join(root, entry.name);
    const stat = await lstat(path);
    if (stat.isDirectory() && !stat.isSymbolicLink()) {
      releases.push({ path, time: stat.mtimeMs });
    }
  }
  releases.sort((a, b) => b.time - a.time || a.path.localeCompare(b.path));
  for (const { path } of releases.slice(keep)) {
    if (!protectedPaths.has(path)) await rm(path, { recursive: true });
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await pruneReleases(...process.argv.slice(2, 5));
}
