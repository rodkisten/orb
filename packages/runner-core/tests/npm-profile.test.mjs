import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import {
  createPreparationPlan,
  preparationDockerfile,
} from "../src/preparation.mjs";
test("npm profile uses frozen installation and fixed tasks", () => {
  const input = {
    repository: "rodkisten/orb",
    sha: "a".repeat(40),
    profile: "npm",
    task: "npm-test",
  };
  const allowed = [input.repository];
  assert.deepEqual(createExecutionPlan(input, allowed).argv, ["npm", "test"]);
  assert.match(
    preparationDockerfile(
      createPreparationPlan(
        input,
        allowed,
        "node@sha256:" + "b".repeat(64),
        Buffer.from("lock"),
      ),
    ),
    /npm ci --ignore-scripts/,
  );
});
