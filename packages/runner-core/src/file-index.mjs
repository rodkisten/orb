import { readdir, lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  buildCompilerIndex,
  queryCompilerIndex,
} from "../../file-intelligence/compiler-resolution.mjs";

export async function collectSources(
  root,
  {
    maxFiles = 2000,
    maxBytes = 8 * 1024 * 1024,
    maxFileBytes = 256 * 1024,
  } = {},
) {
  const files = Object.create(null);
  const warnings = [];
  let bytes = 0;
  let count = 0;
  let visited = 0;
  async function walk(relative = "", depth = 0) {
    if (depth > 32 || visited >= 20000) {
      warnings.push("Traversal limit reached");
      return;
    }
    const entries = await readdir(join(root, relative), {
      withFileTypes: true,
    });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (++visited > 20000 || count >= maxFiles || bytes >= maxBytes) {
        warnings.push("Index budget reached");
        return;
      }
      const path = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (
          ![".git", "node_modules", "dist", "coverage", ".next"].includes(
            entry.name,
          )
        )
          await walk(path, depth + 1);
        continue;
      }
      if (
        !entry.isFile() ||
        !(
          /\.[cm]?[jt]sx?$/.test(path) ||
          /(?:^|\/)(?:tsconfig[^/]*|package)\.json$/.test(path)
        )
      )
        continue;
      const stat = await lstat(join(root, path));
      if (
        !stat.isFile() ||
        stat.size > maxFileBytes ||
        bytes + stat.size > maxBytes
      ) {
        warnings.push("Skipped: " + path);
        continue;
      }
      files[path] = await readFile(join(root, path), "utf8");
      bytes += stat.size;
      count++;
    }
  }
  await walk();
  return { files, warnings, bytes, count };
}

/** Cache only within this authorized service instance; bounded LRU and TTL. */
export function createFileIndex({
  checkout,
  ts,
  allowedRepositories,
  maxEntries = 2,
  ttlMs = 300000,
}) {
  const allowed = new Set(
    allowedRepositories.map((repo) => repo.toLowerCase()),
  );
  const cache = new Map();
  const pending = new Map();
  return async ({ repository, sha, path, depth = 3 }) => {
    if (
      !allowed.has(repository.toLowerCase()) ||
      !/^[a-f0-9]{40}$/.test(sha) ||
      !path ||
      path
        .split("/")
        .some(
          (part) =>
            !part || part === "." || part === ".." || part.includes("\\"),
        )
    )
      throw new Error("Invalid index target");
    if (!Number.isInteger(depth) || depth < 1 || depth > 5)
      throw new Error("Invalid depth");
    const key = repository.toLowerCase() + ":" + sha;
    let entry = cache.get(key);
    const cached = !!entry && entry.expires > Date.now();
    if (!cached) {
      cache.delete(key);
      if (!pending.has(key)) {
        if (pending.size >= 2) throw new Error("Index busy");
        pending.set(
          key,
          (async () => {
            const source = await checkout({
              repository,
              sha,
              sourceOnly: true,
            });
            try {
              if (source.sha !== sha) throw new Error("Index SHA mismatch");
              const data = await collectSources(source.context);
              const started = Date.now();
              const index = buildCompilerIndex(ts, data.files);
              const value = {
                index,
                warnings: data.warnings,
                count: data.count,
                buildMs: Date.now() - started,
                expires: Date.now() + ttlMs,
              };
              cache.set(key, value);
              while (cache.size > maxEntries)
                cache.delete(cache.keys().next().value);
              return value;
            } finally {
              await source.cleanup();
            }
          })().finally(() => pending.delete(key)),
        );
      }
      entry = await pending.get(key);
    } else {
      cache.delete(key);
      cache.set(key, entry);
    }
    const started = Date.now();
    const result = queryCompilerIndex(entry.index, path, depth);
    return {
      ...result,
      repository,
      sha,
      cached,
      indexedFiles: entry.count,
      indexBuildMs: entry.buildMs,
      graphQueryMs: Date.now() - started,
      warnings: [...entry.warnings, ...result.warnings],
    };
  };
}
