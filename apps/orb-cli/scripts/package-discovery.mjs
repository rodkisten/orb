import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const binary = process.argv[2];
if (!binary)
  throw new Error("Usage: node package-discovery.mjs PATH_TO_ORB_BINARY");
const destination = dirname(resolve(binary));
const source = fileURLToPath(
  new URL("../../../packages/file-intelligence/", import.meta.url),
);
await mkdir(destination, { recursive: true });
const stage = await mkdtemp(join(destination, ".orb-discovery-"));
try {
  for (const file of [
    "cli-tool.mjs",
    "cli-discovery.mjs",
    "cli-ir.mjs",
    "cli-manifest.mjs",
    "cli-migration.mjs",
  ]) {
    await cp(join(source, file), join(stage, file));
  }
  await writeFile(
    join(stage, "package.json"),
    JSON.stringify({
      name: "orb-discovery-runtime",
      private: true,
      type: "module",
      dependencies: { typescript: "5.9.3" },
    }),
  );
  const result = spawnSync(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["install", "--ignore-scripts", "--omit=dev", "--no-audit", "--no-fund"],
    { cwd: stage, stdio: "inherit", shell: false },
  );
  if (result.error || result.status !== 0)
    throw result.error ?? new Error("Analyzer dependency installation failed");
  await rename(stage, join(destination, "orb-discovery"));
} finally {
  await rm(stage, { recursive: true, force: true });
}
