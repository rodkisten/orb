import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, delimiter, extname } from "node:path";
import { existsSync, lstatSync } from "node:fs";
import {
  resolveAutofixTools,
  resolveCodeStandardsBinary,
} from "./autofix-tools.mjs";

const tasks = Object.freeze({
  "oxfmt-check": ["oxfmt", "--check"],
  oxlint: ["oxlint", "."],
  "oxlint-type-aware": ["oxlint", "--type-aware", "."],
  "oxlint-type-check": ["oxlint", "--type-aware", "--type-check", "."],
  "code-standards": ["rod-standards", ".", "--full"],
});

function resolveNativeTsgolint(root) {
  const localRequire = createRequire(join(root, "package.json"));
  let manifest;
  try {
    manifest = localRequire.resolve("oxlint-tsgolint/package.json");
  } catch {
    const wrapper = resolveCodeStandardsBinary(root, "oxlint-tsgolint");
    if (!wrapper) throw new Error("TSGoLint unavailable");
    manifest = wrapper;
  }
  const require = createRequire(manifest);
  const executable = process.platform === "win32" ? "tsgolint.exe" : "tsgolint";

  return require.resolve(
    "@oxlint-tsgolint/" +
      process.platform +
      "-" +
      process.arch +
      "/" +
      executable,
  );
}

function resolveCheckBinary(root, engine) {
  if (engine === "rod-standards") {
    const binary = join(root, "node_modules/.bin/rod-standards");
    if (!existsSync(binary)) throw new Error("Code Standards unavailable");
    return binary;
  }

  const tools = resolveAutofixTools(root, "package.json");
  const binary =
    tools.available[engine]?.binary ?? resolveCodeStandardsBinary(root, engine);

  if (!binary) throw new Error("Configured tool unavailable: " + engine);
  return binary;
}

function changedFormatFiles() {
  const extensions = new Set([
    ".js",
    ".jsx",
    ".mjs",
    ".cjs",
    ".ts",
    ".tsx",
    ".mts",
    ".cts",
    ".json",
    ".jsonc",
    ".yaml",
    ".yml",
    ".css",
    ".scss",
    ".less",
    ".html",
    ".vue",
    ".md",
    ".mdx",
    ".graphql",
    ".gql",
    ".svelte",
    ".astro",
  ]);
  const locks = new Set([
    "pnpm-lock.yaml",
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
  ]);
  const names = execFileSync(
    "git",
    [
      "diff",
      "--no-renames",
      "--name-only",
      "--diff-filter=ACM",
      "-z",
      "HEAD^",
      "HEAD",
    ],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
  )
    .split("\0")
    .filter(Boolean);
  return names
    .filter(
      (name) =>
        extensions.has(extname(name).toLowerCase()) &&
        !locks.has(name.split("/").at(-1)) &&
        existsSync(name) &&
        lstatSync(name).isFile(),
    )
    .map((name) => "./" + name);
}

function run() {
  const task = process.argv[2];
  if (!Object.hasOwn(tasks, task) || process.argv.length !== 3)
    throw new Error("Unsupported Oxc check task");

  const root = process.cwd();
  const [engine, ...args] = tasks[task];
  if (task === "oxfmt-check") {
    const files = changedFormatFiles();
    console.error("[orb-oxc-check] changed files: " + files.length);
    if (!files.length) return;
    args.push("--", ...files);
  }
  const binary = resolveCheckBinary(root, engine);
  const env = {
    ...process.env,
    npm_config_offline: "true",
  };

  if (args.includes("--type-aware")) {
    const native = resolveNativeTsgolint(root);
    env.PATH = dirname(native) + delimiter + (env.PATH ?? "");
  }

  if (task === "code-standards" && existsSync(join(root, ".rod-baseline.json")))
    args.push("--baseline", ".rod-baseline.json");

  const result = spawnSync(binary, args, {
    cwd: root,
    env,
    stdio: "inherit",
    timeout: 540000,
  });

  if (result.error) throw result.error;
  if (result.signal) throw new Error("Oxc check terminated: " + result.signal);

  process.exitCode = result.status ?? 1;
}

try {
  run();
} catch (error) {
  console.error("[orb-oxc-check]", error.message);
  process.exitCode = 1;
}
