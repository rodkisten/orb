import assert from "node:assert/strict";
import { test } from "node:test";
import { createHttpFlowApiBridge } from "../src/api-bridge.ts";

const input = {
  repository: "rodkisten/orb",
  branch: "feat/orb-flow",
  expectedHeadSha: "a".repeat(40),
  message: "test",
  operationId: "flow-test-1234",
  files: [{ path: "a", content: "b" }],
  allowSafeRebase: false,
  dryRun: false,
  deploy: false,
  deadlineSeconds: 30,
};
const config = { url: "https://api.example.test", token: "x".repeat(32) };

test("pending gate and formatted candidate are polled with identical intent", async (t) => {
  const gate = {
    commitSha: "b".repeat(40),
    passed: true,
    effectiveHeadSha: input.expectedHeadSha,
  };

  let calls = 0;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/flow/commit/gate");
    assert.deepEqual(JSON.parse(options.body), input);
    assert.equal(options.redirect, "manual");
    calls++;

    if (calls === 1)
      return Response.json(
        { code: "ORB_QUALITY_GATE_FORMAT_APPLIED" },
        { status: 503 },
      );

    if (calls === 2)
      return Response.json(
        { code: "ORB_QUALITY_GATE_PENDING" },
        { status: 503 },
      );

    return Response.json(gate);
  });

  const result = await createHttpFlowApiBridge(config).gate(
    input,
    new AbortController().signal,
  );

  assert.deepEqual(result, gate);
  assert.equal(calls, 3);
});

test("terminal rejection is not polled", async (t) => {
  let calls = 0;

  t.mock.method(globalThis, "fetch", async () => {
    calls++;

    return Response.json({ code: "FLOW_GATE_PROOF_REQUIRED" }, { status: 409 });
  });
  await assert.rejects(
    createHttpFlowApiBridge(config).gate(input, new AbortController().signal),
    {
      code: "FLOW_GATE_PROOF_REQUIRED",
      retryable: false,
    },
  );
  assert.equal(calls, 1);
});

test("abort stops a gate waiting for a pending job", async (t) => {
  const controller = new AbortController();

  let calls = 0;

  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    setTimeout(() => controller.abort(new Error("stop")), 10);

    return Response.json({ code: "ORB_QUALITY_GATE_PENDING" }, { status: 503 });
  });
  await assert.rejects(
    createHttpFlowApiBridge(config).gate(input, controller.signal),
    /stop/,
  );
  assert.equal(calls, 1);
});

test("deploy observes pending proof without changing the published SHA", async (t) => {
  const published = { sha: "b".repeat(40), reachable: true };

  let calls = 0;

  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.pathname, "/flow/commit/deploy");
    assert.deepEqual(JSON.parse(options.body).published, published);

    if (++calls === 1)
      return Response.json({ code: "FLOW_DEPLOY_PENDING" }, { status: 503 });

    return Response.json({
      confirmed: true,
      deployedSha: published.sha,
      rollback: false,
    });
  });

  const result = await createHttpFlowApiBridge(config).deploy(
    input,
    published,
    new AbortController().signal,
  );

  assert.equal(result.deployedSha, published.sha);
  assert.equal(calls, 2);
});
