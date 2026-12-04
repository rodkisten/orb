import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import { containerArguments } from "../src/executor.mjs";

const plan = createExecutionPlan(
  { repository: "rodkisten/orb", sha: "a".repeat(40), task: "test" },
  ["rodkisten/orb"],
);
test("compiler tasks receive bounded resources", () => {
  for (const task of [
    "typecheck",
    "npm-typecheck",
    "build",
    "npm-build",
    "test",
    "npm-test",
  ]) {
    const check = createExecutionPlan(
      { repository: "rodkisten/orb", sha: "a".repeat(40), task },
      ["rodkisten/orb"],
    );
    assert.equal(check.limits.memoryBytes, 4 * 1073741824);
    assert.equal(check.limits.timeoutSeconds, 600);
    assert.equal(check.limits.cpu, 2);
    const args = containerArguments(
      check,
      "sha256:" + "a".repeat(64),
      "orb-run-abc",
    );
    assert.equal(args[args.indexOf("--memory") + 1], "4294967296");
    assert.equal(args[args.indexOf("--memory-swap") + 1], "4294967296");
    assert.ok(args.includes("NODE_OPTIONS=--max-old-space-size=3072"));
    assert.ok(args.includes("--network=none"));
  }
  const lightweight = createExecutionPlan(
    { repository: "rodkisten/orb", sha: "a".repeat(40), task: "git-head" },
    ["rodkisten/orb"],
  );
  assert.equal(lightweight.limits.memoryBytes, 1073741824);
  assert.equal(lightweight.limits.cpu, 1);
  assert.equal(lightweight.limits.timeoutSeconds, 300);
  assert.ok(
    !containerArguments(lightweight, "sha256:" + "a".repeat(64), "orb-run-abc").some(
      (arg) => arg.startsWith("NODE_OPTIONS="),
    ),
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
