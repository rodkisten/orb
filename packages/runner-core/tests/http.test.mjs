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
    worker: { cancel: (id) => queue.cancelQueued(id) },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = "http://127.0.0.1:" + server.address().port;
  const headers = { Authorization: "Bearer " + token };
  try {
    assert.equal((await fetch(base + "/jobs")).status, 401);
    const response = await fetch(base + "/jobs", {
      method: "POST",
      headers,
      body: JSON.stringify({
        repository: "rodkisten/orb",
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
    await new Promise((resolve) => server.close(resolve));
    queue.close();
    logs.close();
  }
});
