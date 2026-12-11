import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";
import { createRequire } from "node:module";
import {
  buildCompilerIndex,
  queryCompilerIndex,
} from "./compiler-resolution.mjs";

export function createModuleContext(root) {
  const base = realpathSync(root);
  const ts = createRequire(resolve(base, "apps/api/package.json"))(
    "typescript",
  );
  const files = Object.create(null);
  const paths = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: base, maxBuffer: 16 * 1024 * 1024 },
  )
    .toString()
    .split("\0");

  let bytes = 0;
  let skipped = 0;

  for (const name of new Set(paths)) {
    if (!/\.[cm]?[jt]sx?$|(?:^|\/)(?:tsconfig[^/]*|package)\.json$/.test(name))
      continue;

    try {
      const path = realpathSync(resolve(base, name));
      const rel = relative(base, path);

      if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
        skipped++;
        continue;
      }

      const stat = statSync(path);

      if (
        !stat.isFile() ||
        stat.size > 1024 * 1024 ||
        bytes + stat.size > 32 * 1024 * 1024
      ) {
        skipped++;
        continue;
      }

      files[name] = readFileSync(path, "utf8");
      bytes += stat.size;
    } catch {
      skipped++;
    }
  }

  const index = buildCompilerIndex(ts, files);
  const cache = new Map();

  return (path) => {
    if (!Object.hasOwn(files, path)) return null;

    if (!cache.has(path)) {
      const result = queryCompilerIndex(index, path, 2);

      cache.set(path, {
        dependencies: result.dependencies.slice(0, 20),
        consumers: result.dependents.slice(0, 20),
        tests: result.tests.slice(0, 10),
        imports: result.evidence.filter((e) => e.from === path).slice(0, 30),
        incomingReferences: result.evidence
          .filter((e) => e.target === path)
          .slice(0, 30),
        unresolved: result.unresolved
          .filter((e) => e.from === path)
          .slice(0, 20),
        complete: false,
        resolution: result.resolution,
        skippedFiles: skipped,
      });
    }

    return cache.get(path);
  };
}
