import assert from "node:assert/strict";
import test from "node:test";

import {
  OperationCoordinator,
  operationResult,
} from "../src/mcp/operation-coordinator.ts";

function record(overrides = {}) {
  return {
    repository: "rodkisten/orb",
    id: "operation-1",
    kind: "test",
    digest: "digest",
    trace_id: "trace-1",
    state: "queued",
    revision: 0,
    attempt: 0,
    fence: 0,
    lease_token: null,
    lease_until: null,
    control: "none",
    input_json: '{"sha":"abc"}',
    checkpoint_json: "null",
    evidence_json: "[]",
    error_json: "null",
    outcome_confirmed: 1,
    retryable: 0,
    created_at: 100,
    updated_at: 100,
    ...overrides,
  };
}

function fixture(handler) {
  let row = record();
  let now = 100;
  let executions = 0;

  const journal = {
    async require() {
      return { ...row };
    },

    async claim() {
      return { acquired: true, row: { ...row } };
    },

    async acquire(snapshot, duration) {
      if (row.state !== "queued" || row.revision !== snapshot.revision)
        return null;

      row = {
        ...row,
        state: "running",
        revision: row.revision + 1,
        attempt: row.attempt + 1,
        fence: row.fence + 1,
        lease_token: "lease-1",
        lease_until: now + duration,
      };

      return {
        token: row.lease_token,
        fence: row.fence,
        until: row.lease_until,
      };
    },

    async renew(snapshot, lease, duration) {
      if (row.fence !== lease.fence || row.lease_until <= now) return null;

      row.lease_until = now + duration;

      return { ...lease, until: row.lease_until };
    },

    async checkpoint(snapshot, lease, data, evidence) {
      if (
        snapshot.revision !== row.revision ||
        lease.fence !== row.fence ||
        row.lease_until <= now
      )
        return false;

      row.checkpoint_json = JSON.stringify(data);

      if (evidence !== undefined) {
        row.evidence_json = JSON.stringify(evidence);
      }

      row.revision++;
      return true;
    },

    async finish(snapshot, lease, outcome) {
      if (
        snapshot.revision !== row.revision ||
        lease.fence !== row.fence ||
        row.lease_until <= now
      )
        return false;

      row = {
        ...row,
        state: outcome.state,
        revision: row.revision + 1,
        evidence_json:
          outcome.evidence === undefined
            ? row.evidence_json
            : JSON.stringify(outcome.evidence),
        error_json: JSON.stringify(outcome.error ?? null),
        outcome_confirmed: outcome.outcomeConfirmed === false ? 0 : 1,
        retryable: outcome.retryable ? 1 : 0,
        lease_token: null,
        lease_until: null,
        control: "none",
      };

      return true;
    },

    async requestControl(snapshot, control) {
      row.revision++;

      if (row.state === "running") {
        row.control = control;
      } else {
        row.state = control === "pause" ? "paused" : "cancelled";
      }

      return true;
    },

    async recoverExpired() {
      row.state = "blocked";
      row.outcome_confirmed = 0;
      row.retryable = 0;
      row.lease_token = null;
      row.lease_until = null;
      row.revision++;
      return true;
    },

    async requeue(snapshot, mode) {
      if (!row.outcome_confirmed) {
        throw new Error("OPERATION_RECONCILIATION_REQUIRED");
      }

      if (mode === "retry" && !row.retryable) {
        throw new Error("OPERATION_NOT_RETRYABLE");
      }

      row.state = "queued";
      row.control = "none";
      row.retryable = 0;
      row.revision++;
      return true;
    },
  };

  const coordinator = new OperationCoordinator(
    journal,
    new Map([
      [
        "test",
        async (context) => {
          executions++;
          return handler(context);
        },
      ],
    ]),
    {
      leaseMs: 1000,
      now: () => now,
    },
  );

  return {
    coordinator,
    advance: () => coordinator.advance(row.repository, row.id),
    status: () => coordinator.status(row.repository, row.id),
    control: (action) => coordinator.control(row.repository, row.id, action),
    retry: () => coordinator.retry(row.repository, row.id),
    resume: () => coordinator.resume(row.repository, row.id),
    executions: () => executions,
    expire: () => {
      now += 2000;
    },
    snapshot: () => ({ ...row }),
  };
}

const success = async () => ({
  state: "succeeded",
  evidence: [{ kind: "verified-test" }],
});

test("queued operation is resumable", () => {
  const result = operationResult(record());
  assert.equal(result.status, "queued");
  assert.equal(result.resumeRequired, true);
});

test("successful operation exposes evidence", () => {
  const result = operationResult(
    record({
      state: "succeeded",
      evidence_json: '[{"kind":"verified"}]',
    }),
  );

  assert.equal(result.status, "succeeded");
  assert.equal(result.evidence.length, 1);
});

test("public result excludes lease credentials", () => {
  const result = operationResult(
    record({
      state: "running",
      lease_token: "private-lease-token",
    }),
  );

  assert.equal(JSON.stringify(result).includes("private-lease-token"), false);
});

test("ambiguous operation cannot be retried", () => {
  const result = operationResult(
    record({
      state: "blocked",
      outcome_confirmed: 0,
    }),
  );

  assert.equal(result.retryable, false);
  assert.equal(result.resumeRequired, true);
  assert.equal(result.error.code, "AMBIGUOUS_OUTCOME");
});

test("executes an authorized handler", async () => {
  const f = fixture(success);
  const result = await f.advance();

  assert.equal(result.status, "succeeded");
  assert.equal(f.executions(), 1);
});

test("does not execute completed operation again", async () => {
  const f = fixture(success);

  await f.advance();
  await f.advance();

  assert.equal(f.executions(), 1);
});

test("concurrent advances execute once", async () => {
  const f = fixture(success);

  await Promise.all([f.advance(), f.advance()]);

  assert.equal(f.executions(), 1);
  assert.equal((await f.status()).status, "succeeded");
});

test("persists handler checkpoint", async () => {
  const f = fixture(async (context) => {
    await context.checkpoint({ stage: "validated" });
    return success();
  });

  const result = await f.advance();

  assert.deepEqual(JSON.parse(JSON.stringify(result.data.checkpoint)), {
    stage: "validated",
  });
});

test("passes stable identity and fencing", async () => {
  const f = fixture(async (context) => {
    assert.equal(context.operationId, "operation-1");
    assert.equal(context.traceId, "trace-1");
    assert.equal(context.attempt, 1);
    assert.equal(context.fence, 1);
    return success();
  });

  assert.equal((await f.advance()).status, "succeeded");
});

test("handler exceptions become ambiguous outcomes", async () => {
  const f = fixture(async () => {
    throw new Error("transport failure");
  });

  const result = await f.advance();

  assert.equal(result.status, "blocked");
  assert.equal(result.error.code, "AMBIGUOUS_OUTCOME");
  assert.equal(result.retryable, false);
});

test("ambiguous operation does not replay", async () => {
  const f = fixture(async () => {
    throw new Error("unknown outcome");
  });

  await f.advance();
  await f.advance();

  assert.equal(f.executions(), 1);

  await assert.rejects(f.resume(), /RECONCILIATION_REQUIRED/);
});

test("confirmed retryable failure can be retried", async () => {
  let calls = 0;

  const f = fixture(async () => {
    if (++calls === 1) {
      return {
        state: "failed",
        error: { code: "PROCESS_FAILURE" },
        retryable: true,
      };
    }

    return success();
  });

  const first = await f.advance();

  assert.equal(first.retryable, true);
  assert.equal((await f.retry()).status, "queued");
  assert.equal((await f.advance()).status, "succeeded");
  assert.equal(f.executions(), 2);
});

test("queued cancellation prevents execution", async () => {
  const f = fixture(success);

  assert.equal((await f.control("cancel")).status, "cancelled");
  await f.advance();

  assert.equal(f.executions(), 0);
});

test("paused operation can resume", async () => {
  const f = fixture(success);

  await f.control("pause");

  assert.equal((await f.advance()).status, "paused");
  assert.equal(f.executions(), 0);

  await f.resume();

  assert.equal((await f.advance()).status, "succeeded");
});

test("handler acknowledges cooperative pause", async () => {
  let f;

  f = fixture(async (context) => {
    await f.control("pause");

    assert.equal(await context.control(), "pause");
    assert.equal(context.signal.aborted, true);

    await context.checkpoint({ stage: "paused" });

    return { state: "paused" };
  });

  const result = await f.advance();

  assert.equal(result.status, "paused");
  assert.equal(result.data.checkpoint.stage, "paused");
});

test("handler acknowledges cooperative cancellation", async () => {
  let f;

  f = fixture(async (context) => {
    await f.control("cancel");

    assert.equal(await context.control(), "cancel");

    return { state: "cancelled" };
  });

  assert.equal((await f.advance()).status, "cancelled");
});

test("control request alone never confirms cancellation", async () => {
  let f;

  f = fixture(async () => {
    await f.control("cancel");
    return success();
  });

  const result = await f.advance();

  assert.equal(result.status, "running");
  assert.equal(result.data.control, "cancel");
});

test("expired execution becomes blocked, never replayed", async () => {
  let f;

  f = fixture(async () => {
    f.expire();
    return success();
  });

  const result = await f.advance();

  assert.equal(result.status, "blocked");
  assert.equal(result.retryable, false);
  assert.equal(f.executions(), 1);
});

test("handler can renew its lease", async () => {
  const f = fixture(async (context) => {
    await context.renew();
    return success();
  });

  assert.equal((await f.advance()).status, "succeeded");
});

test("unknown handler kind is rejected before claim", async () => {
  const f = fixture(success);

  await assert.rejects(
    f.coordinator.start({
      repository: "rodkisten/orb",
      id: "unknown",
      kind: "unsupported",
      input: {},
    }),
    /UNSUPPORTED_KIND/,
  );
});
