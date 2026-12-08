import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeJobState,
  waitForJob,
  isTerminal,
} from "../src/mcp/job-engine-state.ts";

test("job wait polls until actual terminal status", async () => {
  let time = 0;
  const states = ["queued", "running", "succeeded"];
  const result = await waitForJob(
    async () => ({ state: states.shift() }),
    5000,
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  assert.equal(result.terminal, true);
  assert.equal(result.status.state, "succeeded");
  assert.equal(result.resumeRequired, false);
});

test("deadline and unknown state never imply success", async () => {
  let time = 0;
  const result = await waitForJob(
    async () => ({ state: "running" }),
    2000,
    async (ms) => {
      time += ms;
    },
    () => time,
  );
  assert.equal(result.resumeRequired, true);
  assert.equal(result.terminal, false);
  assert.equal(isTerminal(normalizeJobState("unexpected")), false);
  assert.equal(isTerminal("failed"), true);
  assert.equal(isTerminal("timed_out"), true);
  assert.equal(isTerminal("canceled"), true);
});
