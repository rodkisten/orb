import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

import {
  adaptHttpResponse,
  createProtocolReply,
  negotiateProtocol,
} from "./http.mjs";

import { OrbProtocolError } from "./result.mjs";

const id = "12345678-1234-1234-1234-123456789012";

const base = {
  requestId: "request-1",
  traceId: "trace-1",
  durationMs: 10,
};

const adapt = (input) => adaptHttpResponse({ ...base, ...input });

const job = (state, exitCode) =>
  adapt({
    statusCode: 200,
    pathname: `/jobs/${id}`,
    payload: {
      id,
      state,
      result: { exitCode },
    },
  });

test("legacy negotiation", () => {
  assert.equal(negotiateProtocol({}), "legacy");
});

test("v1 negotiation", () => {
  assert.equal(negotiateProtocol({ "x-orb-protocol": "1" }), "v1");
});

test("unsupported version negotiation", () => {
  assert.equal(negotiateProtocol({ "x-orb-protocol": "2" }), "unsupported");
});

test("HTTP acceptance is not completion", () => {
  const result = adapt({
    statusCode: 202,
    payload: { id },
  });

  assert.equal(result.status, "queued");
  assert.equal(result.operationId, id);
  assert.equal(result.resumeRequired, true);
});

test("successful query includes response evidence", () => {
  const result = adapt({
    statusCode: 200,
    payload: { healthy: true },
  });

  assert.equal(result.status, "succeeded");
  assert.equal(result.evidence[0].kind, "http-response");
});

test("running job remains running", () => {
  assert.equal(job("running", null).status, "running");
});

test("queued job remains queued", () => {
  assert.equal(job("queued", null).status, "queued");
});

test("completed job preserves exit code", () => {
  const result = job("succeeded", 0);

  assert.equal(result.status, "succeeded");
  assert.equal(result.exitCode, 0);
});

test("failed job preserves exit code", () => {
  const result = job("failed", 42);

  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 42);
  assert.equal(result.error.code, "PROCESS_FAILURE");
});

test("timed out job has typed error", () => {
  assert.equal(job("timed_out", 124).error.code, "TIMEOUT");
});

test("cancelled job is normalized", () => {
  assert.equal(job("canceled", null).status, "cancelled");
});

test("unknown job state is not reported as success", () => {
  const result = job("unexpected", null);

  assert.equal(result.status, "blocked");
  assert.equal(result.resumeRequired, true);
});

test("contradictory success is blocked", () => {
  const result = job("succeeded", 1);

  assert.equal(result.status, "blocked");
  assert.equal(result.error.outcomeConfirmed, false);
});

test("authorization failure is typed", () => {
  assert.equal(
    adapt({
      statusCode: 401,
      payload: { error: "Unauthorized" },
    }).error.code,
    "UNAUTHORIZED",
  );
});

test("idempotency conflicts retain domain error", () => {
  assert.equal(
    adapt({
      statusCode: 409,
      payload: { code: "IDEMPOTENCY_CONFLICT" },
    }).error.code,
    "IDEMPOTENCY_CONFLICT",
  );
});

test("ambiguous mutation failure cannot retry blindly", () => {
  const result = adapt({
    statusCode: 503,
    method: "POST",
    payload: {},
  });

  assert.equal(result.retryable, false);
  assert.equal(result.resumeRequired, true);
});

test("read-only unavailable service can retry", () => {
  const result = adapt({
    statusCode: 503,
    method: "GET",
    payload: {},
  });

  assert.equal(result.retryable, true);
});

test("typed error disables ambiguous retry", () => {
  const error = new OrbProtocolError("AMBIGUOUS_OUTCOME", "Unknown result", {
    retryable: true,
    outcomeConfirmed: false,
  });

  assert.equal(error.retryable, false);
});

test("HTTP integration preserves legacy clients", async () => {
  const server = createServer((req, res) => {
    createProtocolReply(req, res)(200, { id });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const url = `http://127.0.0.1:${server.address().port}/info`;

    const legacy = await fetch(url);

    assert.deepEqual(await legacy.json(), { id });

    const modern = await fetch(url, {
      headers: { "X-Orb-Protocol": "1" },
    });

    assert.equal(modern.headers.get("x-orb-protocol"), "1");

    const result = await modern.json();

    assert.equal(result.version, 1);
    assert.equal(result.status, "succeeded");
    assert.equal(result.data.id, id);

    const unsupported = await fetch(url, {
      headers: { "X-Orb-Protocol": "99" },
    });

    assert.equal(unsupported.status, 406);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
