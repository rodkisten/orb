import test from "node:test";
import assert from "node:assert/strict";
import { createRunnerServer } from "../src/http.mjs";
import { openQueue } from "../src/queue.mjs";
import { openLogs } from "../src/logs.mjs";

test("SSE resumes after last event and closes on terminal state", async () => {
  const queue = openQueue(":memory:", ["rodkisten/orb"]);
  const logs = openLogs(":memory:");
  const id = queue.enqueue({
    repository: "rodkisten/orb",
    sha: "a".repeat(40),
    task: "test",
  });
  logs.append(id, "stdout", Buffer.from("first"));
  logs.append(id, "stderr", Buffer.from("second"));
  const cursor = logs.read(id, 0, 1).nextCursor;
  queue.cancelQueued(id);
  const token = "a".repeat(32);
  const server = createRunnerServer({ queue, logs, token, worker: {} });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url =
      "http://127.0.0.1:" + server.address().port + "/jobs/" + id + "/events";
    const response = await fetch(url, {
      headers: {
        Authorization: "Bearer " + token,
        "Last-Event-ID": String(cursor),
      },
    });
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    const body = await response.text();
    assert.ok(!body.includes(Buffer.from("first").toString("base64")));
    assert.ok(body.includes(Buffer.from("second").toString("base64")));
    assert.match(body, /event: done/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    queue.close();
    logs.close();
  }
});
