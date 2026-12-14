import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openQueue } from "../src/queue.mjs";

const repository = "rodkisten/orb";
const sessionId = "development-session";
const sha = "a".repeat(40);

const identity = { repository, sessionId };

function openInput(overrides = {}) {
  return { ...identity, sha, ...overrides };
}

function execInput(overrides = {}) {
  return {
    ...identity,
    executionId: "execution-1",
    task: "test",
    ...overrides,
  };
}

function fixture(t, options) {
  const queue = openQueue(":memory:", [repository], options);

  t.after(() => queue.close());

  return queue;
}

function snapshot(queue) {
  return queue.getSession(repository, sessionId);
}

function finish(queue, id, status = "succeeded") {
  assert.equal(
    queue.finish(id, {
      status,
      exitCode: status === "succeeded" ? 0 : 1,
    }),
    true,
  );
}

test("opens an immutable session", (t) => {
  const queue = fixture(t);
  const session = queue.openSession(openInput());

  assert.equal(session.state, "open");
  assert.equal(session.sha, sha);
  assert.equal(session.revision, 0);
  assert.equal(session.activeJobs, 0);
});

test("session open is idempotent", (t) => {
  const queue = fixture(t);

  assert.deepEqual(
    queue.openSession(openInput()),
    queue.openSession(openInput()),
  );
});

test("rejects mutable commit references", (t) => {
  const queue = fixture(t);

  assert.throws(
    () => queue.openSession(openInput({ sha: "main" })),
    /Immutable commit SHA required/,
  );
});

test("rejects changing session commit", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.throws(
    () =>
      queue.openSession(
        openInput({
          sha: "b".repeat(40),
        }),
      ),
    { code: "IDEMPOTENCY_CONFLICT" },
  );
});

test("rejects unauthorized repositories", (t) => {
  const queue = fixture(t);

  assert.throws(
    () =>
      queue.openSession(
        openInput({
          repository: "foreign/repository",
        }),
      ),
    /Repository outside configured owner scope/,
  );
});

test("rejects invalid session identities", (t) => {
  const queue = fixture(t);

  assert.throws(
    () =>
      queue.openSession(
        openInput({
          sessionId: "../unsafe",
        }),
      ),
    /Invalid session identity/,
  );
});

test("executes through existing queue", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  const execution = queue.executeSession(execInput());
  const job = queue.claim();

  assert.equal(job.id, execution.jobId);
  assert.equal(job.sha, sha);
  assert.equal(job.repository, repository);
  assert.equal(snapshot(queue).activeJobs, 1);
});

test("rejects execution SHA overrides", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          sha: "b".repeat(40),
        }),
      ),
    /Invalid session input/,
  );
});

test("rejects arbitrary shell overrides", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          shell: "sh",
        }),
      ),
    /Invalid session input/,
  );
});

test("execution replay preserves job identity", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  const first = queue.executeSession(execInput());
  const second = queue.executeSession(execInput());

  assert.equal(first.jobId, second.jobId);
  assert.equal(second.replayed, true);
  assert.equal(queue.admissionStatus().queued, 1);
});

test("execution identity cannot change task", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());
  queue.executeSession(execInput());

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          task: "typecheck",
        }),
      ),
    { code: "IDEMPOTENCY_CONFLICT" },
  );
});

test("execution identity cannot change arguments", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());
  queue.executeSession(execInput());

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          args: ["changed"],
        }),
      ),
    { code: "IDEMPOTENCY_CONFLICT" },
  );
});

test("invalid task leaves session unchanged", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          task: "unknown-task",
        }),
      ),
    /Unsupported task/,
  );

  assert.equal(snapshot(queue).jobs.length, 0);
  assert.equal(snapshot(queue).revision, 0);
});

test("storage failure rolls back session admission", (t) => {
  const queue = fixture(t, {
    canEnqueue: () => false,
  });

  queue.openSession(openInput());

  assert.throws(() => queue.executeSession(execInput()), {
    code: "RUNNER_STORAGE_MAINTENANCE",
  });

  assert.equal(snapshot(queue).jobs.length, 0);
});

test("runner draining prevents new executions", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());
  queue.setDraining(true);

  assert.throws(() => queue.executeSession(execInput()), {
    code: "RUNNER_DRAINING",
  });

  assert.equal(snapshot(queue).jobs.length, 0);
});

test("empty session closes immediately", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.equal(queue.closeSession(identity).state, "closed");
});

test("close drains active jobs", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  const execution = queue.executeSession(execInput());

  assert.equal(queue.closeSession(identity).state, "closing");

  assert.equal(queue.claim().id, execution.jobId);

  finish(queue, execution.jobId);

  assert.equal(snapshot(queue).state, "closed");
});

test("closing session rejects new executions", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());
  queue.executeSession(execInput());
  queue.closeSession(identity);

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          executionId: "execution-2",
        }),
      ),
    /Session is not open/,
  );
});

test("closed session permits idempotent lookup", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  const first = queue.executeSession(execInput());

  queue.claim();
  finish(queue, first.jobId);
  queue.closeSession(identity);

  const replay = queue.executeSession(execInput());

  assert.equal(replay.jobId, first.jobId);
  assert.equal(replay.replayed, true);
  assert.equal(snapshot(queue).state, "closed");
});

test("closed session cannot reopen", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());
  queue.closeSession(identity);

  assert.equal(queue.openSession(openInput()).state, "closed");
});

test("close is idempotent", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  assert.deepEqual(queue.closeSession(identity), queue.closeSession(identity));
});

test("failed jobs do not prevent session closure", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  const execution = queue.executeSession(execInput());

  queue.claim();
  queue.closeSession(identity);

  finish(queue, execution.jobId, "failed");

  assert.equal(snapshot(queue).state, "closed");
  assert.equal(snapshot(queue).jobs[0].state, "failed");
});

test("session identities are repository scoped", (t) => {
  const queue = openQueue(":memory:", [repository, "rodkisten/jardim"]);

  t.after(() => queue.close());

  queue.openSession(openInput());

  queue.openSession(
    openInput({
      repository: "rodkisten/jardim",
      sha: "b".repeat(40),
    }),
  );

  assert.equal(
    queue.getSession("rodkisten/jardim", sessionId).sha,
    "b".repeat(40),
  );

  assert.equal(snapshot(queue).sha, sha);
});

test("session history survives database restart", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "orb-session-"));

  const filename = join(directory, "jobs.sqlite");
  const first = openQueue(filename, [repository]);

  first.openSession(openInput());

  const execution = first.executeSession(execInput());

  first.close();

  const second = openQueue(filename, [repository]);

  t.after(() => {
    second.close();
    rmSync(directory, { recursive: true, force: true });
  });

  assert.equal(snapshot(second).jobs[0].id, execution.jobId);

  assert.equal(second.executeSession(execInput()).jobId, execution.jobId);
});

test("separate connections preserve close fencing", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "orb-session-fencing-"));

  const filename = join(directory, "jobs.sqlite");

  const first = openQueue(filename, [repository]);
  const second = openQueue(filename, [repository]);

  t.after(() => {
    first.close();
    second.close();
    rmSync(directory, { recursive: true, force: true });
  });

  first.openSession(openInput());
  first.executeSession(execInput());

  second.closeSession(identity);

  assert.throws(
    () =>
      first.executeSession(
        execInput({
          executionId: "execution-2",
        }),
      ),
    /Session is not open/,
  );

  assert.equal(snapshot(first).jobs.length, 1);
});

test("session execution history is bounded", (t) => {
  const queue = fixture(t);

  queue.openSession(openInput());

  for (let index = 0; index < 256; index++) {
    queue.executeSession(
      execInput({
        executionId: `execution-${index}`,
      }),
    );
  }

  assert.throws(
    () =>
      queue.executeSession(
        execInput({
          executionId: "overflow",
        }),
      ),
    /Session execution limit reached/,
  );

  assert.equal(snapshot(queue).jobs.length, 256);
});

test("missing session cannot execute", (t) => {
  const queue = fixture(t);

  assert.throws(() => queue.executeSession(execInput()), /Session not found/);
});
