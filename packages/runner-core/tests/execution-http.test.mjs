import assert from "node:assert/strict";
import test from "node:test";
import { once } from "node:events";

import { openQueue } from "../src/queue.mjs";
import { createRunnerServer } from "../src/http.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);
const token = "test-only-token-".repeat(4);

async function fixture(t) {
  const queue = openQueue(":memory:", [repository]);

  const server = createRunnerServer({
    queue,
    worker: {},
    logs: {},
    token,
    info: {},
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    queue.close();
  });

  async function request(path, options = {}) {
    const response = await fetch(base + path, {
      method: options.method ?? "GET",
      headers: {
        ...(options.authorized === false
          ? {}
          : { authorization: `Bearer ${token}` }),
        ...(options.body === undefined
          ? {}
          : { "content-type": "application/json" }),
      },
      ...(options.body === undefined
        ? {}
        : { body: JSON.stringify(options.body) }),
    });

    return {
      status: response.status,
      body: await response.json(),
    };
  }

  return { queue, request };
}

const identity = {
  repository,
  sessionId: "http-session",
};

const prefix = "/v1/execution/session";

test("HTTP execution routes require authentication", async (t) => {
  const { request } = await fixture(t);

  for (const path of [
    "/v1/execution/capabilities",
    "/v1/execution/batch",
    "/v1/execution/pipeline",
    prefix,
    prefix + "/open",
    prefix + "/exec",
    prefix + "/close",
  ]) {
    const result = await request(path, {
      authorized: false,
    });

    assert.equal(result.status, 401);
  }
});

test("HTTP advertises actual execution capabilities", async (t) => {
  const { request } = await fixture(t);

  const result = await request("/v1/execution/capabilities");

  assert.equal(result.status, 200);
  assert.equal(result.body.execution.atomicBatch, true);
  assert.equal(result.body.execution.pipeline, true);
  assert.equal(result.body.execution.persistentSessions, true);
});

test("HTTP batch admits existing queue jobs", async (t) => {
  const { queue, request } = await fixture(t);

  const result = await request("/v1/execution/batch", {
    method: "POST",
    body: {
      repository,
      sha,
      operationId: "http-batch",
      jobs: [
        { name: "test", task: "test" },
        { name: "types", task: "typecheck" },
      ],
    },
  });

  assert.equal(result.status, 202);
  assert.equal(result.body.jobs.length, 2);
  assert.equal(queue.admissionStatus().queued, 2);
});

test("HTTP pipeline exposes persisted graph", async (t) => {
  const { request } = await fixture(t);

  const operationId = "http-pipeline";

  const result = await request("/v1/execution/pipeline", {
    method: "POST",
    body: {
      repository,
      sha,
      operationId,
      jobs: [
        { name: "test", task: "test" },
        {
          name: "types",
          task: "typecheck",
          dependsOn: ["test"],
        },
      ],
    },
  });

  assert.equal(result.status, 202);

  const query = new URLSearchParams({
    repository,
    operationId,
  });

  const status = await request("/v1/execution/pipeline?" + query);

  assert.equal(status.status, 200);
  assert.equal(status.body.total, 2);
  assert.equal(status.body.state, "queued");
});

test("HTTP session lifecycle uses real SQLite queue", async (t) => {
  const { queue, request } = await fixture(t);

  const opened = await request(prefix + "/open", {
    method: "POST",
    body: { ...identity, sha },
  });

  assert.equal(opened.status, 200);
  assert.equal(opened.body.state, "open");

  const execution = await request(prefix + "/exec", {
    method: "POST",
    body: {
      ...identity,
      executionId: "test",
      task: "test",
    },
  });

  assert.equal(execution.status, 202);

  const closing = await request(prefix + "/close", {
    method: "POST",
    body: identity,
  });

  assert.equal(closing.status, 200);
  assert.equal(closing.body.state, "closing");

  const job = queue.claim();

  assert.equal(job.id, execution.body.jobId);

  queue.finish(job.id, {
    status: "succeeded",
    exitCode: 0,
  });

  const status = await request(prefix + "?" + new URLSearchParams(identity));

  assert.equal(status.status, 200);
  assert.equal(status.body.state, "closed");
  assert.equal(status.body.activeJobs, 0);
});

test("HTTP missing session returns not found", async (t) => {
  const { request } = await fixture(t);

  const result = await request(prefix + "?" + new URLSearchParams(identity));

  assert.equal(result.status, 404);
});

test("HTTP rejects execution after closure", async (t) => {
  const { request } = await fixture(t);

  await request(prefix + "/open", {
    method: "POST",
    body: { ...identity, sha },
  });

  await request(prefix + "/close", {
    method: "POST",
    body: identity,
  });

  const result = await request(prefix + "/exec", {
    method: "POST",
    body: {
      ...identity,
      executionId: "test",
      task: "test",
    },
  });

  assert.equal(result.status, 409);
});

test("HTTP rejects unsafe session input", async (t) => {
  const { request } = await fixture(t);

  const result = await request(prefix + "/open", {
    method: "POST",
    body: {
      ...identity,
      sha,
      shell: "sh",
    },
  });

  assert.equal(result.status, 400);
});
