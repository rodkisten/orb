import { test } from "node:test";
import assert from "node:assert/strict";

import {
  adaptJobSnapshot,
  decodeServicePayload,
  readServicePayload,
  formatProtocolSummary,
} from "./client.mjs";

import { createOrbResult } from "./result.mjs";

const snapshot = {
  id: "job-123",
  source: "runner",
  state: "running",
  exitCode: null,
};

test("legacy service responses remain compatible", () => {
  const value = { id: "job-123" };
  const decoded = decodeServicePayload(value, null);

  assert.equal(decoded.protocol, "legacy");
  assert.deepEqual(decoded.data, value);
  assert.equal(decoded.result, null);
});

test("legacy version field is not mistaken for an envelope", () => {
  const value = { version: 1, data: "legacy" };

  assert.deepEqual(decodeServicePayload(value, null).data, value);
});

test("negotiated responses expose validated payload", () => {
  const result = createOrbResult({
    operationId: "job-123",
    traceId: "trace-1",
    status: "running",
    data: snapshot,
  });

  const decoded = decodeServicePayload(result, "1");

  assert.equal(decoded.protocol, "v1");
  assert.equal(decoded.result.status, "running");
  assert.equal(decoded.data.id, snapshot.id);
});

test("invalid versioned response is rejected", () => {
  assert.throws(() => decodeServicePayload({ id: "job-123" }, "1"), {
    code: "VALIDATION_FAILURE",
  });
});

test("unsupported version is rejected", () => {
  assert.throws(() => decodeServicePayload({}, "2"), {
    code: "UNSUPPORTED_CAPABILITY",
  });
});

test("response decoder uses negotiated HTTP header", async () => {
  const response = new Response(
    JSON.stringify(
      createOrbResult({
        operationId: "job-123",
        traceId: "trace-1",
        status: "queued",
      }),
    ),
    { headers: { "X-Orb-Protocol": "1" } },
  );

  const decoded = await readServicePayload(response);

  assert.equal(decoded.result.status, "queued");
});

test("legacy HTTP response is decoded without negotiation", async () => {
  const response = new Response('{"id":"job-123"}');

  assert.equal((await readServicePayload(response)).data.id, "job-123");
});

test("running snapshot requires continuation", () => {
  const result = adaptJobSnapshot(snapshot, "trace-1");

  assert.equal(result.status, "running");
  assert.equal(result.resumeRequired, true);
  assert.equal(result.nextActions[0].kind, "poll");
});

test("completed snapshot preserves evidence", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "succeeded",
      exitCode: 0,
      sha: "commit-123",
      cleanupConfirmed: true,
    },
    "trace-1",
  );

  assert.equal(result.status, "succeeded");
  assert.equal(result.evidence[0].sha, "commit-123");
  assert.equal(result.evidence[0].cleanupConfirmed, true);
});

test("failed snapshot preserves exit code", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "failed",
      exitCode: 42,
    },
    "trace-1",
  );

  assert.equal(result.status, "failed");
  assert.equal(result.exitCode, 42);
  assert.equal(result.error.code, "PROCESS_FAILURE");
});

test("timeout has a typed error", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "timed_out",
    },
    "trace-1",
  );

  assert.equal(result.error.code, "TIMEOUT");
});

test("cancellation is normalized", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "canceled",
    },
    "trace-1",
  );

  assert.equal(result.status, "cancelled");
});

test("unknown state cannot become successful", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "unknown",
    },
    "trace-1",
  );

  assert.equal(result.status, "blocked");
  assert.equal(result.resumeRequired, true);
  assert.equal(result.retryable, false);
});

test("contradictory successful state requires reconciliation", () => {
  const result = adaptJobSnapshot(
    {
      ...snapshot,
      state: "succeeded",
      exitCode: 1,
    },
    "trace-1",
  );

  assert.equal(result.status, "blocked");
  assert.equal(result.error.outcomeConfirmed, false);
});

test("text summary preserves continuation semantics", () => {
  const result = adaptJobSnapshot(snapshot, "trace-1");
  const output = formatProtocolSummary(result);

  assert.match(output, /status: running/);
  assert.match(output, /continuation: required/);
  assert.match(output, /evidence: 1/);
});
