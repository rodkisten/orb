import test from "node:test";
import assert from "node:assert/strict";
import { parseBrowserHealth } from "../../../browser/scripts/health.mjs";
import { getBrowserPlan } from "../src/browser-recipe.mjs";

function status(state, health) {
  return JSON.stringify({
    Service: "orbrowser",
    Name: "orbrowser",
    State: state,
    Health: health,
  });
}

test("browser health only succeeds for running and healthy containers", () => {
  assert.equal(parseBrowserHealth(status("running", "healthy")).healthy, true);
  for (const [state, health] of [
    ["restarting", ""],
    ["running", "starting"],
    ["running", "unhealthy"],
    ["exited", ""],
  ]) {
    assert.equal(parseBrowserHealth(status(state, health)).healthy, false);
  }
});

test("browser health parses JSON arrays and rejects missing container", () => {
  assert.equal(
    parseBrowserHealth("[" + status("running", "healthy") + "]").healthy,
    true,
  );
  assert.throws(() => parseBrowserHealth(""), /no browser status/);
  assert.throws(
    () =>
      parseBrowserHealth(
        status("running", "healthy").replaceAll("orbrowser", "other"),
      ),
    /not found/,
  );
});

test("browser start waits for the healthcheck, not just detached startup", () => {
  const plan = getBrowserPlan("browser-start", "rodkisten/orb", "synced");
  const command = plan.steps[0].argv;
  assert.ok(command.includes("--wait"));
  assert.ok(command.includes("--wait-timeout"));
  assert.ok(!command.includes("--no-sandbox"));
});
