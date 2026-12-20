import { execFileSync } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { resolve, relative, isAbsolute } from "node:path";
import * as prettier from "prettier";

const [mode, base, head = "HEAD"] = process.argv.slice(2);
if (
  !["check", "write"].includes(mode) ||
  !base ||
  !/^[a-f0-9]{40}$/.test(base) ||
  !/^(HEAD|[a-f0-9]{40})$/.test(head)
) {
  throw new Error(
    "Usage: node scripts/format-changed.mjs check|write BASE_SHA [HEAD_SHA]",
  );
}
const root = process.cwd();
const paths = execFileSync(
  "git",
  ["diff", "--name-only", "-z", "--diff-filter=ACMR", base, head, "--"],
  { maxBuffer: 4 * 1024 * 1024 },
)
  .toString("utf8")
  .split("\0")
  .filter(Boolean);
const report = { checked: [], changed: [], skipped: [], errors: [] };
for (const path of paths) {
  try {
    const absolute = resolve(root, path);
    const rel = relative(root, absolute);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith("../"))
      throw new Error("Path outside repository");
    if (!(await lstat(absolute)).isFile()) {
      report.skipped.push(path);
      continue;
    }
    const config = await prettier.resolveConfig(absolute, {
      editorconfig: true,
    });
    const options = { ...config, filepath: absolute };
    const info = await prettier.getFileInfo(absolute, {
      ignorePath: [".gitignore", ".prettierignore"],
      plugins: config?.plugins,
    });
    if (info.ignored || (!info.inferredParser && !config?.parser)) {
      report.skipped.push(path);
      continue;
    }
    const source = await readFile(absolute, "utf8");
    const formatted = await prettier.format(source, options);
    report.checked.push(path);
    if (source !== formatted) {
      report.changed.push(path);
      if (mode === "write") await writeFile(absolute, formatted);
    }
  } catch (error) {
    report.errors.push({
      path,
      error: error instanceof Error ? error.message : "Formatting failed",
    });
  }
}
console.log(JSON.stringify(report, null, 2));
if (report.errors.length || (mode === "check" && report.changed.length))
  process.exitCode = 1;
