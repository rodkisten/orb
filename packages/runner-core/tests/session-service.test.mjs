import { test } from "node:test";
import assert from "node:assert/strict";

import { openQueue } from "../src/queue.mjs";
import { openSessionRegistry } from "../src/session-registry.mjs";
import { openSessionCheckpoints } from "../src/session-checkpoints.mjs";
import { createSessionManager } from "../src/session-manager.mjs";
import { createSessionService } from "../src/session-service.mjs";
import { createExecutionAdmission } from "../src/execution-admission.mjs";
import { createRunnerServer } from "../src/http.mjs";
import { createHash } from "node:crypto";

test("session HTTP lifecycle participates in runner drain", async (t) => {
  const repository = "rodkisten/orb";
  const sha = "a".repeat(40);
  const allowedRepositories = [repository];
  const token = "test-token-".repeat(4);

  const queue = openQueue(":memory:", allowedRepositories);
  const registry = openSessionRegistry(":memory:", {
    allowedRepositories,
  });
  const checkpoints = openSessionCheckpoints(":memory:");
  const admission = createExecutionAdmission({ capacity: 1 });

  let executions = 0;
  let finish;

  const manager = createSessionManager({
    registry,
    checkpoints,
    allowedRepositories,
    ensureImage: async () => {},
    execute: async () => {
      executions++;

      await new Promise((resolve) => {
        finish = resolve;
      });

      const payload = Buffer.alloc(0);

      return {
        status: "succeeded",
        exitCode: 0,
        cleanupConfirmed: true,
        sessionCheckpoint: {
          payload,
          sha256: createHash("sha256").update(payload).digest("hex"),
        },
      };
    },
  });

  const sessions = createSessionService({
    manager,
    queue,
    admission,
    storage: {
      run: async (task) => task(),
    },
    logs: {
      append() {},
      command() {},
    },
  });

  const server = createRunnerServer({
    queue,
    sessions,
    token,
    worker: {
      cancel: () => false,
      activeIds: [],
      size: 1,
    },
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  t.after(async () => {
    finish?.();
    await sessions.stop();
    await new Promise((resolve) => server.close(resolve));
    checkpoints.close();
    registry.close();
    queue.close();
  });

  const base = `http://127.0.0.1:${server.address().port}`;

  async function request(path, body, authorized = true) {
    const response = await fetch(base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        ...(authorized ? { Authorization: `Bearer ${token}` } : {}),
        "Content-Type": "application/json",
      },
      ...(body === undefined
        ? {}
        : {
            body: JSON.stringify(body),
          }),
    });

    return {
      status: response.status,
      data: await response.json(),
    };
  }

  assert.equal((await request("/sessions", undefined, false)).status, 401);

  const created = await request("/sessions", {
    repository,
    sha,
  });

  assert.equal(created.status, 201);

  const id = created.data.id;

  const submitted = await request(`/sessions/${id}/run`, {
    argv: ["node", "--version"],
  });

  assert.equal(submitted.status, 202);

  for (let i = 0; i < 100 && !finish; i++)
    await new Promise((resolve) => setTimeout(resolve, 10));

  assert.equal(executions, 1);

  for (const [action, body] of [
    ["run", { argv: ["node", "--version"] }],
    ["rollback", { generation: 1 }],
    ["close", {}],
  ]) {
    const conflict = await request(`/sessions/${id}/${action}`, body);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.code, "session_busy");
  }
  assert.equal(queue.admissionStatus().running, 1);

  queue.setDraining(true);

  const draining = await request("/admission");

  assert.equal(draining.data.draining, 1);
  assert.equal(draining.data.running, 1);

  assert.equal(
    (
      await request(`/sessions/${id}/run`, {
        argv: ["node", "--version"],
      })
    ).status,
    503,
  );

  finish();

  const jobId = submitted.data.id;

  let job;

  for (let i = 0; i < 100; i++) {
    job = (await request(`/jobs/${jobId}`)).data;

    if (job.state === "succeeded") break;

    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  assert.equal(job.state, "succeeded");
  assert.equal(queue.admissionStatus().running, 0);

  const session = await request(`/sessions/${id}`);

  assert.equal(session.data.checkpointGeneration, 1);

  const history = await request(`/sessions/${id}/history`);

  assert.equal(history.data.length, 1);

  queue.setDraining(false);

  assert.equal((await request(`/sessions/${id}/close`, {})).status, 200);
});
