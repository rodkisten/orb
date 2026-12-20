import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import { containerArguments } from "../src/executor.mjs";

const plan = createExecutionPlan(
  { repository: "rodkisten/orb", sha: "a".repeat(40), task: "test" },
  ["rodkisten/orb"],
);
test("format-diff is an allowlisted task bound to a trusted image script", () => {
  const format = createExecutionPlan(
    { repository: "rodkisten/orb", sha: "a".repeat(40), task: "format-diff" },
    ["rodkisten/orb"],
  );
  assert.deepEqual(format.argv, ["node", "/opt/orb-tools/format-diff.mjs"]);
  assert.ok(
    containerArguments(
      format,
      "sha256:" + "a".repeat(64),
      "orb-run-abc",
    ).includes("--network=none"),
  );
});

test("formatter payload is not forwarded through the ordinary runner log stream", async () => {
  const { readFile } = await import("node:fs/promises");
  const source = await readFile(
    new URL("../src/executor.mjs", import.meta.url),
    "utf8",
  );
  assert.match(
    source,
    /formatterChunks\.push\(chunk\);[\s\S]*?return;[\s\S]*?const remaining = plan\.limits\.outputBytes/,
  );
});

test("local immutable image IDs preserve isolation", () => {
  const id = "sha256:" + "a".repeat(64);
  const args = containerArguments(plan, id, "orb-run-abc");
  assert.ok(args.includes(id));
  assert.ok(args.includes("--pull=never"));
  assert.ok(args.includes("--network=none"));
});

test("requires pinned image, isolation flags, and a writable pnpm task-state root", () => {
  const args = containerArguments(
    plan,
    "orb-prepared@sha256:" + "b".repeat(64),
    "orb-run-abc",
  );
  for (const flag of [
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--pull=never",
  ])
    assert.ok(args.includes(flag));
  assert.ok(
    args.includes(
      "/scratch:rw,exec,nosuid,nodev,size=512m,uid=10001,gid=10001",
    ),
  );
  assert.deepEqual(args.slice(-1), ["test"]);
  assert.ok(args.includes("PNPM_CONFIG_CACHE_DIR=/opt/pnpm-cache"));
  assert.ok(args.includes("npm_config_verify_deps_before_run=false"));
  assert.ok(args.includes("npm_config_offline=true"));
  assert.ok(args.includes("PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false"));
  assert.ok(args.includes("PNPM_CONFIG_OFFLINE=true"));
  const shell = args[args.indexOf("-c") + 1];
  assert.match(shell, /--exclude='\.\/node_modules'/);
  assert.match(shell, /mkdir -p \/scratch\/node_modules/);
  assert.match(shell, /\.pnpm-task-run-state-v1/);
  assert.match(shell, /git rev-parse --verify HEAD/);
  assert.match(shell, /git_workspace_ready/);
  assert.ok(
    shell.includes(
      'export PATH="/scratch/node_modules/.bin:/workspace/node_modules/.bin:$PATH"',
    ),
  );
  const check = createExecutionPlan(
    { repository: "rodkisten/orb", sha: "a".repeat(40), task: "typecheck" },
    ["rodkisten/orb"],
  );
  assert.ok(check.argv.includes("--workspace-concurrency=1"));
  const build = createExecutionPlan(
    { repository: "rodkisten/orb", sha: "a".repeat(40), task: "build" },
    ["rodkisten/orb"],
  );
  assert.ok(build.argv.includes("--workspace-concurrency=1"));
  assert.match(shell, /ln -s "\$source" "\/scratch\/node_modules\/\$name"/);
  assert.doesNotMatch(
    shell,
    /ln -s \/workspace\/node_modules \/scratch\/node_modules/,
  );
  assert.doesNotMatch(shell, /cp -R \/workspace\/\./);
  assert.throws(() => containerArguments(plan, "node:latest", "orb-run-abc"));
});

test("Oxc tasks use trusted isolated scripts", () => {
  for (const task of [
    "oxfmt-check",
    "oxlint",
    "oxlint-type-aware",
    "oxlint-type-check",
    "code-standards",
    "format-diff-oxfmt",
    "format-diff-prettier",
  ]) {
    const plan = createExecutionPlan(
      {
        repository: "rodkisten/orb",
        sha: "a".repeat(40),
        task,
      },
      ["rodkisten/orb"],
    );
    const format = task.startsWith("format-diff-");
    assert.deepEqual(
      plan.argv,
      format
        ? ["node", "/opt/orb-tools/format-diff.mjs", task.slice(12)]
        : ["node", "/opt/orb-tools/oxc-check.mjs", task],
    );
    assert.equal(plan.isolation.network, "none");
  }
});
