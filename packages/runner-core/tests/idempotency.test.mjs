import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openQueue } from "../src/queue.mjs";
import { createRunnerServer } from "../src/http.mjs";

const input = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  task: "test",
  idempotencyKey: "b".repeat(64),
};

test("key survives reopen and draining; mismatched jobs cannot reuse it", () => {
  const dir = mkdtempSync(join(tmpdir(), "orb-queue-"));
  const filename = join(dir, "jobs.sqlite");
  let queue = openQueue(filename, [input.repository]);
  try {
    const id = queue.enqueue(input);
    queue.close();
    queue = openQueue(filename, [input.repository]);
    queue.setDraining(true);
    assert.equal(queue.enqueue(input), id);
    assert.throws(() => queue.enqueue({ ...input, task: "build" }), {
      code: "IDEMPOTENCY_CONFLICT",
    });
    assert.throws(() => queue.enqueue({ ...input, sha: "c".repeat(40) }), {
      code: "IDEMPOTENCY_CONFLICT",
    });
    assert.throws(
      () => queue.enqueue({ ...input, idempotencyKey: "d".repeat(64) }),
      {
        code: "RUNNER_DRAINING",
      },
    );
    assert.equal(queue.claim().id, id);
    assert.equal(queue.claim(), null);
    assert.equal(queue.finish(id, { status: "failed" }), true);
    assert.equal(queue.enqueue(input), id);
    queue.setDraining(false);
    assert.notEqual(queue.enqueue({ ...input, idempotencyKey: undefined }), id);
    assert.notEqual(
      queue.enqueue({ ...input, idempotencyKey: "d".repeat(64) }),
      id,
    );
  } finally {
    queue.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("concurrent HTTP retries create a single job and reject missing/conflicting keys", async () => {
  const queue = openQueue(":memory:", [input.repository]);
  const token = "t".repeat(32);
  const server = createRunnerServer({ queue, token });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + server.address().port + "/jobs/idempotent";
  const post = (body) =>
    fetch(url, {
      method: "POST",
      headers: { Authorization: ["Bearer", token].join(" ") },
      body: JSON.stringify(body),
    });
  try {
    const responses = await Promise.all(
      Array.from({ length: 16 }, () => post(input)),
    );
    assert.ok(responses.every((response) => response.status === 202));
    const ids = await Promise.all(
      responses.map(async (response) => (await response.json()).id),
    );
    assert.equal(new Set(ids).size, 1);
    assert.equal(queue.admissionStatus().queued, 1);
    assert.equal(
      (await post({ ...input, idempotencyKey: undefined })).status,
      400,
    );
    assert.equal((await post({ ...input, task: "build" })).status, 409);
    assert.equal(queue.admissionStatus().queued, 1);
  } finally {
    const closed = new Promise((resolve) => server.close(resolve));
    server.closeAllConnections();
    await closed;
    queue.close();
  }
});
