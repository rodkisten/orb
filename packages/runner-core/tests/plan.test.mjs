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
  assert.equal(plan.limits.timeoutSeconds, 600);
  assert.equal(plan.limits.memoryBytes, 4 * 1073741824);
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

test("accepts new repositories under configured owners", () => {
  assert.equal(
    createExecutionPlan(
      { ...input, repository: "RodKisten/new-project" },
      allowed,
    ).repository,
    "rodkisten/new-project",
  );
  for (const repository of [
    "other/repo",
    "rodkisten/..",
    "rodkisten/a/b",
    "../repo",
  ]) {
    assert.throws(() => createExecutionPlan({ ...input, repository }, allowed));
  }
  assert.throws(() => createExecutionPlan(input, []));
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

test("exposes only bounded local Git tasks", () => {
  const sha = "a".repeat(40);
  const expected = new Map([
    ["git-status", ["git", "status", "--short", "--branch"]],
    ["git-head", ["git", "rev-parse", "HEAD"]],
    ["git-log", ["git", "log", "-1", "--oneline", "--decorate=short"]],
    ["git-diff", ["git", "diff", "--stat"]],
  ]);

  for (const [task, argv] of expected) {
    const plan = createExecutionPlan(
      { repository: "rodkisten/orb", sha, task },
      allowed,
    );
    assert.deepEqual(plan.argv, argv);
    assert.equal(plan.isolation.network, "none");
  }
});

test("fixed tasks accept empty arguments but reject command overrides", () => {
  for (const task of ["test", "typecheck", "build", "format"]) {
    const fixed = { ...input, task };
    assert.deepEqual(
      createExecutionPlan({ ...fixed, args: [] }, allowed),
      createExecutionPlan(fixed, allowed),
    );
    for (const args of [["--help"], null, "", {}]) {
      assert.throws(
        () => createExecutionPlan({ ...fixed, args }, allowed),
        /Invalid CLI arguments/,
      );
    }
  }
});
