import assert from "node:assert/strict";
import test from "node:test";
import {
  runnerJobSchemas,
  registerRunnerExecutionJobs,
} from "../src/mcp/runner-execution-jobs.ts";
import {
  retryableRunnerJob,
  readOriginalRunnerArgs,
} from "../src/mcp/runner-retry-policy.ts";

const repository = "rodkisten/orb";
const jobId = "00000000-0000-4000-8000-000000000001";

const failed = {
  state: "failed",
  result: {
    cleanupConfirmed: true,
    exitCode: 1,
  },
};

test("accepts confirmed failed job with cleanup", () => {
  assert.equal(retryableRunnerJob(failed), true);
});

for (const state of [
  "queued",
  "running",
  "succeeded",
  "timed_out",
  "canceled",
]) {
  test("rejects retry of " + state, () => {
    assert.equal(retryableRunnerJob({ ...failed, state }), false);
  });
}

test("rejects missing cleanup confirmation", () => {
  assert.equal(
    retryableRunnerJob({
      state: "failed",
      result: { exitCode: 1 },
    }),
    false,
  );
});

test("rejects missing exit code", () => {
  assert.equal(
    retryableRunnerJob({
      state: "failed",
      result: { cleanupConfirmed: true },
    }),
    false,
  );
});

test("rejects contradictory successful exit code", () => {
  assert.equal(
    retryableRunnerJob({
      state: "failed",
      result: {
        cleanupConfirmed: true,
        exitCode: 0,
      },
    }),
    false,
  );
});

test("preserves original arguments", () => {
  assert.deepEqual(
    readOriginalRunnerArgs({
      cli_args: JSON.stringify(["--filter", "@orb/api"]),
    }),
    ["--filter", "@orb/api"],
  );
});

test("preserves absent arguments", () => {
  assert.equal(readOriginalRunnerArgs({ cli_args: null }), undefined);
});

test("rejects unavailable original arguments", () => {
  assert.throws(() => readOriginalRunnerArgs({}));
});

test("rejects malformed original arguments", () => {
  assert.throws(() =>
    readOriginalRunnerArgs({
      cli_args: '{"shell":"sh"}',
    }),
  );
});

test("accepts immutable individual execution", () => {
  assert.equal(
    runnerJobSchemas.exec.safeParse({
      repository,
      sha: "a".repeat(40),
      operationId: "exec-001",
      task: "test",
    }).success,
    true,
  );
});

test("rejects excessive wait duration", () => {
  assert.equal(
    runnerJobSchemas.wait.safeParse({
      repository,
      jobId,
      timeoutMs: 20001,
    }).success,
    false,
  );
});

test("rejects retry task override", () => {
  assert.equal(
    runnerJobSchemas.retry.safeParse({
      repository,
      jobId,
      operationId: "retry-001",
      task: "build",
    }).success,
    false,
  );
});

test("registers three execution lifecycle tools", () => {
  const tools = new Map();

  registerRunnerExecutionJobs(
    {
      registerTool(name, config, handler) {
        tools.set(name, { config, handler });
      },
    },
    {},
  );

  assert.deepEqual(
    [...tools.keys()].sort(),
    ["runner_exec", "runner_exec_wait", "runner_retry_failed"].sort(),
  );
});
