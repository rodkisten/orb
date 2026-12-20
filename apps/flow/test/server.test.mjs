import test from "node:test";
import assert from "node:assert/strict";
import { createFlowServer } from "../src/server.ts";

const token = "a".repeat(32);
const runId = "11111111-1111-4111-8111-111111111111";

function start(overrides = {}) {
  const calls = { submit: [], cancel: [], list: [] };
  const server = createFlowServer({
    token,
    runs: {
      getStatus: async () => "RUNNING",
      cancel: async (id) => {
        calls.cancel.push(id);
      },
      list: async (limit) => {
        calls.list.push(limit);

        return { rows: [] };
      },
    },
    workflows: {
      commit: {
        runNoWait: async (input) => {
          calls.submit.push(input);

          return { workflowRunId: runId };
        },
      },
    },
    ...overrides,
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const base = "http://127.0.0.1:" + server.address().port;

      resolve({ server, base, calls });
    });
  });
}

const auth = { Authorization: "Bearer " + token };
const validInput = {
  repository: "rodkisten/orb",
  branch: "main",
  expectedHeadSha: "a".repeat(40),
  message: "test commit",
  files: [{ path: "README.md", content: "hi" }],
};

test("rejects unauthenticated callers", async () => {
  const { server, base } = await start();

  try {
    assert.equal((await fetch(base + "/health")).status, 401);
    assert.equal(
      (await fetch(base + "/flow/submit", { method: "POST", body: "{}" }))
        .status,
      401,
    );
  } finally {
    server.close();
  }
});

test("submit returns the run id immediately (202) without waiting", async () => {
  const { server, base, calls } = await start();

  try {
    const response = await fetch(base + "/flow/submit", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify(validInput),
    });

    assert.equal(response.status, 202);

    const body = await response.json();

    assert.equal(body.workflowRunId, runId);
    assert.equal(body.accepted, true);
    assert.equal(calls.submit.length, 1);
    assert.match(body.operationId, /^flow-[a-f0-9]{64}$/);
    assert.equal(calls.submit[0].operationId, body.operationId);
  } finally {
    server.close();
  }
});

test("submit rejects invalid input with a bounded error", async () => {
  const { server, base } = await start();

  try {
    const response = await fetch(base + "/flow/submit", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ repository: "bad repo" }),
    });

    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "invalid_input");
  } finally {
    server.close();
  }
});

test("status reports terminal state and validates the run id", async () => {
  const { server, base } = await start({
    runs: {
      getStatus: async () => "COMPLETED",
      cancel: async () => {},
      list: async () => ({ rows: [] }),
    },
  });

  try {
    const ok = await (
      await fetch(base + "/flow/status/" + runId, { headers: auth })
    ).json();

    assert.equal(ok.status, "COMPLETED");
    assert.equal(ok.terminal, true);

    const bad = await fetch(base + "/flow/status/not-a-uuid", {
      headers: auth,
    });

    assert.equal(bad.status, 400);
  } finally {
    server.close();
  }
});

test("cancel validates the run id and delegates", async () => {
  const { server, base, calls } = await start();

  try {
    const response = await fetch(base + "/flow/cancel", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ workflowRunId: runId }),
    });

    assert.equal(response.status, 200);
    assert.deepEqual(calls.cancel, [runId]);
  } finally {
    server.close();
  }
});

test("list clamps the limit and rejects oversized bodies", async () => {
  const { server, base, calls } = await start();

  try {
    await fetch(base + "/flow/list?limit=9999", { headers: auth });
    assert.deepEqual(calls.list, [50]);

    const big = await fetch(base + "/flow/submit", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: "x".repeat(70000),
    });

    assert.equal(big.status, 413);
  } finally {
    server.close();
  }
});

test("telemetry excludes run IDs and credentials and malformed limits default safely", async () => {
  const events = [];
  const { server, base, calls } = await start({
    log: (event) => events.push(event),
  });

  try {
    await fetch(base + "/flow/status/" + runId, { headers: auth });
    await fetch(base + "/flow/list?limit=NaN", { headers: auth });
    await fetch(base + "/flow/list?limit=2.8", { headers: auth });
    assert.deepEqual(calls.list, [20, 2]);
    assert.deepEqual(
      events.map((event) => event.route),
      ["status", "list", "list"],
    );
    assert.ok(
      events.every((event) => event.status === 200 && event.durationMs >= 0),
    );
    assert.ok(!JSON.stringify(events).includes(runId));
    assert.ok(!JSON.stringify(events).includes(token));
  } finally {
    server.close();
  }
});
