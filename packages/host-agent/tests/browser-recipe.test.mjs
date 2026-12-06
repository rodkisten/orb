import test from "node:test";
import assert from "node:assert/strict";
import { browserRecipes, getBrowserPlan } from "../src/browser-recipe.mjs";

test("browser recipes are bounded and never run arbitrary shell", () => {
  assert.equal(browserRecipes.length, 8);
  for (const recipe of browserRecipes) {
    const plan = getBrowserPlan(recipe, "rodkisten/orb", "synced");
    assert.equal(plan.steps.length, 1);
    if (recipe === "browser-health") {
      assert.deepEqual(plan.steps[0].argv, [
        "node",
        "browser/scripts/health.mjs",
      ]);
    } else {
      assert.equal(plan.steps[0].argv[0], "docker");
    }
    assert.ok(
      !plan.steps[0].argv.some((arg) =>
        /sh$|--privileged|--no-sandbox/.test(arg),
      ),
    );
  }
});

test("browser control requires Orb repo and synchronized checkout", () => {
  assert.throws(
    () => getBrowserPlan("browser-build", "rodkisten/jardim", "synced"),
    /Orb project required/,
  );
  assert.throws(
    () => getBrowserPlan("browser-start", "rodkisten/orb", "local"),
    /synced/,
  );
  assert.equal(getBrowserPlan("verify", "rodkisten/orb", "synced"), null);
});

test("browser lifecycle never mounts host Docker socket into browser", () => {
  const commands = browserRecipes.map((recipe) =>
    getBrowserPlan(recipe, "rodkisten/orb", "synced").steps[0].argv.join(" "),
  );
  assert.ok(
    !commands.some((command) => command.includes("/var/run/docker.sock")),
  );
});
