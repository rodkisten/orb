import test from "node:test";
import assert from "node:assert/strict";
import { createPlan } from "../src/planner.mjs";

const nodeContext = {
  manager: "pnpm",
  cargo: false,
  go: false,
  scripts: {
    typecheck: "tsc --noEmit",
    test: "node --test",
    build: "vite build",
  },
  packages: {
    prettier: "3",
    oxlint: "1",
    oxfmt: "1",
    typescript: "5",
  },
};

test("build recipe verifies Node before building", () => {
  const plan = createPlan(nodeContext, "build");
  assert.equal(plan.producesBuild, true);
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    [
      "pnpm:install",
      "typecheck",
      "prettier",
      "oxlint",
      "oxfmt",
      "pnpm:test",
      "pnpm:build",
    ],
  );
});

test("cargo recipe includes format, check, test and release build", () => {
  const plan = createPlan(
    { manager: null, cargo: true, go: false, scripts: {}, packages: {} },
    "cargo",
  );
  assert.equal(plan.producesBuild, true);
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    ["cargo:fmt", "cargo:check", "cargo:test", "cargo:build"],
  );
});

test("go recipe verifies before build", () => {
  const plan = createPlan(
    { manager: null, cargo: false, go: true, scripts: {}, packages: {} },
    "go",
  );
  assert.deepEqual(
    plan.steps.map((step) => step.name),
    ["go:test", "go:vet", "go:build"],
  );
});

test("explicit formatter recipe fails when tool is absent", () => {
  assert.throws(
    () =>
      createPlan(
        { manager: "npm", cargo: false, go: false, scripts: {}, packages: {} },
        "oxfmt",
      ),
    /not configured/,
  );
});

test("oxformat recipe alias maps to the oxfmt CLI", () => {
  assert.deepEqual(
    createPlan(nodeContext, "oxformat"),
    createPlan(nodeContext, "oxfmt"),
  );
});
