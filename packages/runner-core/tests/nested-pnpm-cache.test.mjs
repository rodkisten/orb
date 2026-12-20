import test from "node:test";
import assert from "node:assert/strict";
import {
  createPreparationPlan,
  preparationDockerfile,
} from "../src/preparation.mjs";

test("nested pnpm preparation shares repository store across lock revisions", () => {
  const repository = "owner/repo";
  const input = {
    repository,
    sha: "a".repeat(40),
    packageManagerVersion: "12.0.0",
    nestedPnpmDirectories: ["experiments/x3"],
  };
  const make = (lock) =>
    createPreparationPlan(
      input,
      [repository],
      "node@sha256:" + "b".repeat(64),
      Buffer.from(lock),
    );
  const first = make("first");
  const second = make("second");
  assert.notEqual(first.cacheKey, second.cacheKey);
  assert.equal(first.storeKey, second.storeKey);
  const line = preparationDockerfile(first)
    .split("\n")
    .find((line) => line.includes("cd /workspace/experiments/x3"));
  assert.ok(line.includes("--frozen-lockfile"));
  assert.ok(line.includes("--ignore-scripts"));
  assert.ok(line.includes("id=orb_npmrc"));
  assert.ok(line.includes(first.storeKey));
});
