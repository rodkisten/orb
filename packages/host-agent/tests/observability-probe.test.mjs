import assert from "node:assert/strict";
import test from "node:test";
import { probeObservability } from "../src/observability-probe.mjs";

test("inventory selects relevant containers and excludes arbitrary metadata", async () => {
  const result = await probeObservability(async (command, args, options) => {
    assert.equal(command, "docker");
    assert.deepEqual(args, ["ps", "-a", "--format", "{{json .}}"]);
    assert.equal(options.timeout, 3000);
    return {
      stdout: [
        JSON.stringify({
          Names: "dozzle",
          Image: "amir20/dozzle",
          State: "running",
          Labels: "private",
        }),
        JSON.stringify({
          Names: "unrelated",
          Image: "redis",
          State: "running",
        }),
      ].join("\n"),
    };
  });
  assert.deepEqual(result, {
    available: true,
    containers: [{ name: "dozzle", image: "amir20/dozzle", state: "running" }],
  });
});

test("unavailable Docker does not leak diagnostics", async () => {
  const result = await probeObservability(async () => {
    throw new Error("private diagnostic");
  });
  assert.deepEqual(result, {
    available: false,
    containers: [],
    reason: "docker_inventory_unavailable",
  });
});
