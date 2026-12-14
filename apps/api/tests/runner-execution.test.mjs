import assert from "node:assert/strict";
import test from "node:test";
import {
  runnerExecutionSchemas as schemas,
  runnerExecutionQuery,
  runnerExecutionError,
  callRunnerExecution,
  registerRunnerExecution,
} from "../src/mcp/runner-execution.ts";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);
const operationId = "development-001";
const sessionId = "session-001";

const batch = {
  repository,
  sha,
  operationId,
  jobs: [
    { name: "typecheck", task: "typecheck" },
    { name: "test", task: "test" },
  ],
};

test("accepts immutable batch", () => {
  assert.equal(schemas.batch.safeParse(batch).success, true);
});

test("rejects mutable references", () => {
  assert.equal(
    schemas.batch.safeParse({ ...batch, sha: "main" }).success,
    false,
  );
});

test("rejects empty batches", () => {
  assert.equal(schemas.batch.safeParse({ ...batch, jobs: [] }).success, false);
});

test("rejects oversized batches", () => {
  assert.equal(
    schemas.batch.safeParse({
      ...batch,
      jobs: Array.from({ length: 33 }, (_, i) => ({
        name: String(i),
        task: "test",
      })),
    }).success,
    false,
  );
});

test("rejects arbitrary shell override", () => {
  assert.equal(
    schemas.batch.safeParse({
      ...batch,
      jobs: [{ name: "test", task: "test", shell: "sh" }],
    }).success,
    false,
  );
});

test("rejects NUL in arguments", () => {
  assert.equal(
    schemas.batch.safeParse({
      ...batch,
      jobs: [{ name: "test", task: "test", args: ["a\0b"] }],
    }).success,
    false,
  );
});

test("rejects oversized arguments", () => {
  assert.equal(
    schemas.batch.safeParse({
      ...batch,
      jobs: [
        {
          name: "test",
          task: "test",
          args: ["a".repeat(4097)],
        },
      ],
    }).success,
    false,
  );
});

test("accepts dependency-aware pipeline", () => {
  assert.equal(
    schemas.pipeline.safeParse({
      ...batch,
      jobs: [batch.jobs[0], { ...batch.jobs[1], dependsOn: ["typecheck"] }],
      failFast: true,
    }).success,
    true,
  );
});

test("rejects malformed dependencies", () => {
  assert.equal(
    schemas.pipeline.safeParse({
      ...batch,
      jobs: [{ ...batch.jobs[0], dependsOn: "test" }],
    }).success,
    false,
  );
});

test("rejects pipeline overrides", () => {
  assert.equal(
    schemas.pipeline.safeParse({
      ...batch,
      concurrency: 100,
    }).success,
    false,
  );
});

test("accepts immutable session", () => {
  assert.equal(
    schemas.sessionOpen.safeParse({
      repository,
      sha,
      sessionId,
    }).success,
    true,
  );
});

test("rejects session execution SHA override", () => {
  assert.equal(
    schemas.sessionExec.safeParse({
      repository,
      sessionId,
      executionId: "execution-001",
      task: "test",
      sha,
    }).success,
    false,
  );
});

test("rejects invalid session identity", () => {
  assert.equal(
    schemas.sessionStatus.safeParse({
      repository,
      sessionId: "../escape",
    }).success,
    false,
  );
});

test("encodes query parameters safely", () => {
  const path = runnerExecutionQuery("/session", {
    repository,
    sessionId: "session:001",
  });

  const url = new URL(path, "https://runner.example");

  assert.equal(url.pathname, "/v1/execution/session");
  assert.equal(url.searchParams.get("repository"), repository);
  assert.equal(url.searchParams.get("sessionId"), "session:001");
});

test("sanitizes unexpected transport errors", () => {
  assert.deepEqual(
    runnerExecutionError(new Error("private infrastructure details")),
    {
      error: "RUNNER_TRANSPORT_FAILURE",
      outcomeConfirmed: false,
      retryable: false,
    },
  );
});

test("does not blindly retry ambiguous HTTP failures", () => {
  assert.equal(
    runnerExecutionError(new Error("RUNNER_HTTP_503")).retryable,
    false,
  );
});

test("rejects unconfigured runner", async () => {
  await assert.rejects(
    callRunnerExecution({}, "/v1/execution/capabilities"),
    /RUNNER_UNCONFIGURED/,
  );
});

test("registers all execution tools without duplicates", () => {
  const tools = new Map();

  const server = {
    registerTool(name, config, handler) {
      assert.equal(tools.has(name), false);
      tools.set(name, { config, handler });
    },
  };

  registerRunnerExecution(server, {});

  assert.deepEqual(
    [...tools.keys()].sort(),
    [
      "runner_capabilities",
      "runner_exec_batch",
      "runner_parallel",
      "runner_pipeline",
      "runner_pipeline_status",
      "runner_session_open",
      "runner_session_exec",
      "runner_session_status",
      "runner_session_close",
    ].sort(),
  );
});

test("invalid input is rejected before transport", async () => {
  const tools = new Map();

  registerRunnerExecution(
    {
      registerTool(name, config, handler) {
        tools.set(name, handler);
      },
    },
    {},
  );

  const result = await tools.get("runner_exec_batch")({
    ...batch,
    sha: "main",
  });

  assert.match(JSON.stringify(result), /RUNNER_INVALID_INPUT/);
});
