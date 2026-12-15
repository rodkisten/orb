import test from "node:test";
import assert from "node:assert/strict";

import { createExecutionPlan } from "../src/index.mjs";

import { selectExecutionMode } from "../src/execution-mode.mjs";

import { containerArguments } from "../src/executor.mjs";

const allowed = ["rodkisten/orb"];

const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  task: "dev-exec",
};

const commands = [
  ["pnpm", "typecheck"],
  ["pnpm", "--filter", "@orb/api", "typecheck"],
  ["pnpm", "run", "custom:script", "--", "--custom-flag"],
  ["npm", "run", "custom"],
  ["yarn", "workspace", "example", "build"],
  ["bun", "run", "custom"],
  ["cargo", "test", "--workspace", "--all-features"],
  ["go", "test", "./..."],
  ["python3", "-m", "pytest"],
  ["oxlint", "--fix", "src/"],
  ["oxfmt", "src/"],
  ["sh", "-c", 'printf "%s\\n" hello'],
  ["node", "-e", "console.log(42)"],
];

for (const args of commands) {
  test(`developer command: ${args.join(" ")}`, () => {
    const plan = createExecutionPlan({ ...input, args }, allowed);

    assert.deepEqual(plan.argv, args);
    assert.equal(plan.isolation.network, "none");
    assert.equal(plan.isolation.rootFilesystem, "readonly");
    assert.equal(plan.isolation.user, "10001:10001");
    assert.equal(plan.isolation.capabilities, "none");
    assert.equal(plan.limits.timeoutSeconds, 600);
    assert.equal(plan.limits.memoryBytes, 4 * 1073741824);
  });
}

test("developer commands cannot use fast mode", () => {
  const plan = createExecutionPlan(
    { ...input, args: ["pnpm", "test"] },
    allowed,
  );

  assert.equal(
    selectExecutionMode(plan, {
      requestedMode: "fast",
      trustedRevision: true,
      persistentAvailable: true,
    }),
    "isolated",
  );
});

test("developer commands support clean isolation", () => {
  const plan = createExecutionPlan(
    { ...input, args: ["node", "--version"] },
    allowed,
  );

  assert.equal(
    selectExecutionMode(plan, {
      requestedMode: "clean",
    }),
    "clean",
  );
});

test("developer commands retain repository authorization", () => {
  assert.throws(() =>
    createExecutionPlan(
      {
        ...input,
        repository: "unauthorized/repo",
        args: ["node", "--version"],
      },
      allowed,
    ),
  );
});

test("developer commands require immutable revisions", () => {
  assert.throws(() =>
    createExecutionPlan(
      {
        ...input,
        sha: "main",
        args: ["node", "--version"],
      },
      allowed,
    ),
  );
});

test("developer commands reject malformed arguments", () => {
  for (const args of [
    [],
    [""],
    ["   "],
    ["--invalid"],
    ["node", "\0"],
    ["node", 42],
    ["node", "x".repeat(7000)],
    Array(65).fill("x"),
    null,
    {},
  ]) {
    assert.throws(() => createExecutionPlan({ ...input, args }, allowed));
  }
});

test("developer containers retain isolation controls", () => {
  const plan = createExecutionPlan(
    {
      ...input,
      args: ["sh", "-c", "echo developer"],
    },
    allowed,
  );

  const args = containerArguments(
    plan,
    "sha256:" + "b".repeat(64),
    "orb-run-1234",
  );

  for (const flag of [
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory",
    "--cpus",
    "--pids-limit",
    "--pull=never",
  ]) {
    assert.ok(args.includes(flag), flag);
  }

  for (const flag of [
    "--privileged",
    "--volume",
    "--mount",
    "--network=host",
    "--pid=host",
  ]) {
    assert.ok(!args.includes(flag), flag);
  }

  assert.deepEqual(args.slice(-3), plan.argv);
});
