import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { registerFlow } from "../src/mcp/flow.ts";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const input = {
  repository: "rodkisten/orb",
  branch: "feat/orb-flow",
  expectedHeadSha: "b".repeat(40),
  operationId: "flow-test-1234",
  message: "test",
  files: [{ path: "a.txt", content: "test" }],
};
const identity = {
  repository: input.repository,
  operationId: input.operationId,
};

function setup(t, overrides = {}) {
  const sqlite = new DatabaseSync(":memory:");

  t.after(() => sqlite.close());
  sqlite.exec(
    readFileSync(
      new URL("../migrations/0014_flow_runs.sql", import.meta.url),
      "utf8",
    ),
  );

  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          return {
            first: async () => sqlite.prepare(sql).get(...args) ?? null,
            run: async () => ({
              meta: {
                changes: Number(sqlite.prepare(sql).run(...args).changes),
              },
            }),
            all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
          };
        },
      };
    },
  };
  const tools = new Map();

  registerFlow(
    {
      registerTool(name, config, handler) {
        tools.set(name, handler);
      },
    },
    {
      ORB_DB: db,
      ORB_CI_REPOSITORIES: "rodkisten/orb,rodkisten/other",
      ORB_FLOW_CONTROL_URL: "https://flow.example.test",
      ORB_FLOW_CONTROL_TOKEN: "t".repeat(32),
      ...overrides,
    },
  );

  return async (name, value) =>
    JSON.parse((await tools.get(name)(value)).content[0].text);
}

test('health reports missing configuration without exposing credentials', async (t) => {
  const call = setup(t, { ORB_FLOW_CONTROL_URL: undefined });

  assert.deepEqual(await call('flow_health', {}), {
    code: 'FLOW_UNCONFIGURED',
  });
});

test('health reports upstream failure without exposing response body', async (t) => {
  const call = setup(t);

  t.mock.method(
    globalThis,
    'fetch',
    async () => new Response('private upstream detail', { status: 503 }),
  );
  assert.deepEqual(await call('flow_health', {}), {
    code: 'FLOW_UPSTREAM_UNAVAILABLE',
  });
});

test("submit journals one run, scopes lookup and never retries an identical operation", async (t) => {
  const call = setup(t);

  let submissions = 0;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "manual");

    if (url.endsWith("/flow/submit")) {
      submissions++;

      const body = JSON.parse(options.body);

      assert.equal(body.dryRun, true);
      assert.equal(body.deploy, false);

      return Response.json({
        operationId: body.operationId,
        workflowRunId: id,
        accepted: true,
      });
    }

    if (url.endsWith("/flow/status/" + id))
      return Response.json({
        workflowRunId: id,
        status: "COMPLETED",
        terminal: true,
        secret: "omit",
      });

    if (url.endsWith("/flow/cancel"))
      return Response.json({ workflowRunId: id, canceled: true });

    throw new Error("unexpected");
  });
  assert.equal((await call("flow_submit", input)).workflowRunId, id);
  assert.equal((await call("flow_submit", input)).workflowRunId, id);
  assert.equal(submissions, 1);
  assert.equal(
    (await call("flow_submit", { ...input, message: "changed" })).code,
    "FLOW_OPERATION_CONFLICT",
  );

  const observed = await call("flow_status", identity);

  assert.equal(observed.terminal, true);
  assert.equal(observed.secret, undefined);
  assert.equal(
    (await call("flow_status", { ...identity, repository: "rodkisten/other" }))
      .code,
    "FLOW_OPERATION_NOT_FOUND",
  );
  assert.equal(
    (await call("flow_wait", { ...identity, timeoutMs: 1000 })).terminal,
    true,
  );
  assert.equal((await call("flow_cancel", identity)).canceled, true);
  assert.equal(
    (await call("flow_list", { repository: "rodkisten/other", limit: 10 }))
      .operations.length,
    0,
  );
  assert.equal(
    (await call("flow_list", { repository: input.repository, limit: 10 }))
      .operations.length,
    1,
  );
});

test("uncertain submission is retained and never sent a second time", async (t) => {
  const call = setup(t);

  let count = 0;

  t.mock.method(globalThis, "fetch", async () => {
    count++;

    throw new Error("lost");
  });
  assert.equal(
    (await call("flow_submit", input)).code,
    "FLOW_SUBMISSION_UNCONFIRMED",
  );
  assert.equal(
    (await call("flow_submit", input)).code,
    "FLOW_SUBMISSION_UNCONFIRMED",
  );
  assert.equal(count, 1);

  const diagnosis = await call("flow_diagnose", identity);

  assert.equal(diagnosis.retrySafe, false);
  assert.equal(diagnosis.reconciliationRequired, true);
  assert.equal(
    (await call("flow_submit", { ...input, repository: "other/private" })).code,
    "FLOW_UNAVAILABLE",
  );
  assert.equal(
    (await call("flow_submit", { ...input, deploy: true, dryRun: false })).code,
    "FLOW_DEPLOY_POLICY_REQUIRED",
  );
});
