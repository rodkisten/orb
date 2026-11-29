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
  assert.deepEqual(plan.argv, ["pnpm", "test"]);
  assert.equal(plan.isolation.network, "none");
  assert.equal(plan.limits.timeoutSeconds, 300);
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
    ["pnpm", "-r", "--if-present", "test"],
  );
});
