import test from "node:test";
import assert from "node:assert/strict";
import { createExecutionPlan } from "../src/index.mjs";
import {
  createPreparationPlan,
  preparationDockerfile,
} from "../src/preparation.mjs";

test("fixed language tasks and preparation profiles", () => {
  const input = { repository: "rodkisten/orb", sha: "a".repeat(40) };
  const allowed = [input.repository];
  assert.deepEqual(
    createExecutionPlan({ ...input, task: "rust-test" }, allowed).argv,
    ["cargo", "test", "--locked", "--offline"],
  );
  assert.equal(
    createExecutionPlan({ ...input, task: "python-test" }, allowed).argv[0],
    "python",
  );
  for (const [profile, command] of [
    ["rust", /cargo fetch --locked/],
    ["python", /--require-hashes/],
    ["typescript", /pnpm install/],
  ]) {
    const plan = createPreparationPlan(
      {
        ...input,
        profile,
        ...(profile === "typescript"
          ? { packageManagerVersion: "12.22.0" }
          : {}),
      },
      allowed,
      "base@sha256:" + "b".repeat(64),
      Buffer.from("lock"),
    );
    assert.match(preparationDockerfile(plan), command);
  }
});
