import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerServer } from "../src/http.mjs";
import { openQueue } from "../src/queue.mjs";
import { openLogs } from "../src/logs.mjs";

test("authenticated job submission, status, logs and cancellation", async () => {
  const queue = openQueue(":memory:", ["rodkisten/orb"]);
  const logs = openLogs(":memory:");
  const token = "a".repeat(32);
  const server = createRunnerServer({
    queue,
    logs,
    token,
    info: {
      releaseSha: "f".repeat(40),
      concurrency: 2,
      nodeVersion: process.version,
    },
    worker: { cancel: (id) => queue.cancelQueued(id) },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  try {
    const headers = new Headers();
    headers.set("Authorization", ["Bearer", token].join(" "));
    assert.equal((await fetch(base + "/jobs")).status, 401);
    assert.equal((await fetch(base + "/info")).status, 401);
    const info = await (await fetch(base + "/info", { headers })).json();
    assert.equal(info.releaseSha, "f".repeat(40));
    assert.equal(info.concurrency, 2);
    assert.equal(info.nodeVersion, process.version);
    // Return actionable rejection codes without disclosing credentials or stack traces.
    for (const [input, expectedCode] of [
      [
        {
          repository: "other/repo",
          sha: "a".repeat(40),
          task: "typecheck",
        },
        "invalid_repository_scope",
      ],
      [
        { repository: "rodkisten/orb", sha: "invalid", task: "typecheck" },
        "invalid_sha",
      ],
      [
        { repository: "rodkisten/orb", sha: "a".repeat(40), task: "shell" },
        "unsupported_task",
      ],
    ]) {
      const rejected = await fetch(base + "/jobs", {
        method: "POST",
        headers,
        body: JSON.stringify(input),
      });
      assert.equal(rejected.status, 400);
      const payload = await rejected.json();
      assert.equal(payload.code, expectedCode);
      assert.ok(!JSON.stringify(payload).includes(token));
      assert.equal(Object.hasOwn(payload, "stack"), false);
    }
    const invalidJson = await fetch(base + "/jobs", {
      method: "POST",
      headers,
      body: "{",
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await invalidJson.json()).code, "invalid_json");
    const response = await fetch(base + "/jobs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        repository: "rodkisten/userscripts-cf",
        sha: "a".repeat(40),
        task: "test",
      }),
    });
    assert.equal(response.status, 202);
    const { id } = await response.json();
    assert.equal(
      (await (await fetch(base + "/jobs/" + id, { headers })).json()).state,
      "queued",
    );
    assert.equal(
      (await fetch(base + "/jobs/" + id + "/logs", { headers })).status,
      200,
    );
    assert.equal(
      (
        await fetch(base + "/jobs/" + id + "/cancel", {
          method: "POST",
          headers,
        })
      ).status,
      202,
    );
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    queue.close();
    logs.close();
  }
});

test("admission reports live slots only to authenticated callers", async () => {
  const queue = openQueue(":memory:", ["rodkisten/orb"]);
  const token = "a".repeat(32);
  const activeIds = [];
  const server = createRunnerServer({
    queue,
    token,
    worker: { size: 2, activeIds },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/admission";
  const headers = { Authorization: "Bearer " + token };
  try {
    assert.equal((await fetch(url)).status, 401);
    const id = queue.enqueue({
      repository: "rodkisten/orb",
      sha: "a".repeat(40),
      task: "test",
    });
    queue.claim();
    const orphan = await (await fetch(url, { headers })).json();
    assert.equal(orphan.running, 1);
    assert.deepEqual(orphan.slots, {
      total: 2,
      active: 0,
      available: 2,
      activeIds: [],
    });
    activeIds.push(id);
    const live = await (await fetch(url, { headers })).json();
    assert.deepEqual(live.slots, {
      total: 2,
      active: 1,
      available: 1,
      activeIds: [id],
    });
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    queue.close();
  }
});
