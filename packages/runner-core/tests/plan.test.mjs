import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";

const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  task: "test",
};
const allowed = ["rodkisten/orb"];

test("builds a fixed command with bounded resources", () => {
  const plan = createExecutionPlan(input, allowed);
  assert.deepEqual(plan.argv, [
    "pnpm",
    "--config.verify-deps-before-run=false",
    "test",
  ]);
  assert.equal(plan.isolation.network, "none");
  assert.equal(plan.limits.timeoutSeconds, 300);
});

test("pnpm tasks disable the pre-run install at CLI precedence", () => {
  const sha = "a".repeat(40);
  for (const task of ["typecheck", "test", "build", "format"]) {
    const plan = createExecutionPlan(
      { repository: "rodkisten/orb", sha, task },
      allowed,
    );
    assert.equal(plan.argv[0], "pnpm");
    assert.equal(plan.argv[1], "--config.verify-deps-before-run=false");
  }
});

test("rejects arbitrary commands, branches and unauthorized repositories", () => {
  for (const patch of [
    { task: "test; id" },
    { task: "constructor" },
    { sha: "main" },
    { repository: "other/repo" },
  ])
    assert.throws(() => createExecutionPlan({ ...input, ...patch }, allowed));
});

test("typescript tasks are workspace-aware and non-interactive", () => {
  const allowed = ["rodkisten/orb"];
  const sha = "a".repeat(40);
  assert.deepEqual(
    createExecutionPlan(
      { repository: "rodkisten/orb", sha, task: "test" },
      allowed,
    ).argv,
    ["pnpm", "--config.verify-deps-before-run=false", "test"],
  );
});
