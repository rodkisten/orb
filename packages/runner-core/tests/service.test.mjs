import test from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/service.mjs";

test("service configuration rejects unsafe or incomplete values", () => {
  const env = {
    ORB_RUNNER_REPOSITORIES: "rodkisten/orb",
    ORB_RUNNER_DATA: "/tmp/orb",
    ORB_RUNNER_TOKEN: "x".repeat(32),
  };
  assert.equal(readConfig(env).port, 8789);
  assert.throws(() => readConfig({ ...env, ORB_RUNNER_PORT: "65536" }));
  assert.throws(() => readConfig({ ...env, ORB_RUNNER_DATA: "relative" }));
  assert.throws(() => readConfig({ ...env, ORB_RUNNER_TOKEN: "short" }));
});
