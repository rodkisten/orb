import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import { containerArguments } from "../src/executor.mjs";

const plan = createExecutionPlan(
  { repository: "rodkisten/orb", sha: "a".repeat(40), task: "test" },
  ["rodkisten/orb"],
);
test("requires pinned image and applies isolation flags", () => {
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
  assert.deepEqual(args.slice(-1), ["test"]);
  assert.throws(() => containerArguments(plan, "node:latest", "orb-run-abc"));
});
