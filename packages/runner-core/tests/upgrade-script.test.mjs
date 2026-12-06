import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

test("upgrade validates before stopping the running service", async () => {
  const script = await readFile(
    new URL("../../../deploy/runner/upgrade.sh", import.meta.url),
    "utf8",
  );
  const testIndex = script.indexOf("━━━ RUNNER TESTS ━━━");
  const stopIndex = script.indexOf("systemctl stop orb-runner");
  assert.ok(testIndex >= 0);
  assert.ok(stopIndex > testIndex);
  assert.match(script, /rolling back/);
  assert.match(script, /http:\/\/127\.0\.0\.1:8789\/jobs/);
});
