import test from "node:test";
import assert from "node:assert/strict";
import { assertJobInput } from "../src/config.mjs";
import { createPlan } from "../src/planner.mjs";
import { getBrowserPlan } from "../src/browser-recipe.mjs";

const projects = new Map([
  ["orb", { repository: "rodkisten/orb" }],
  ["jardim", { repository: "rodkisten/jardim" }],
]);

test("browser admin recipes cannot target other projects", () => {
  for (const recipe of [
    "browser-build",
    "browser-start",
    "browser-stop",
    "browser-logs",
    "prisma-build",
    "prisma-start",
    "prisma-network",
    "prisma-capture-start",
  ]) {
    assert.throws(
      () => assertJobInput({ project: "jardim", recipe }, projects),
      /requires the Orb project/,
    );
    assert.throws(
      () => assertJobInput({ project: "orb", recipe, mode: "local" }, projects),
      /synced/,
    );
    assert.deepEqual(assertJobInput({ project: "orb", recipe }, projects), {
      project: "orb",
      recipe,
    });
  }
});

test("browser lifecycle recipes never run through arbitrary project planner", () => {
  assert.equal(
    getBrowserPlan("browser-config", "rodkisten/orb", "synced").steps[0]
      .argv[1],
    "compose",
  );
  assert.throws(
    () =>
      createPlan(
        { manager: null, cargo: false, go: false, scripts: {}, packages: {} },
        "browser-start",
      ),
    /Unsupported recipe/,
  );
});
