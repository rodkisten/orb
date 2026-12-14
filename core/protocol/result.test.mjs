import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createOrbResult,
  assertOrbResult,
  normalizeError,
  OrbProtocolError,
  parseOrbResult,
  serializeOrbResult,
  redact,
  isTerminal,
} from "./result.mjs";

const base = {
  operationId: "operation-123",
  traceId: "trace-123",
};

const success = () =>
  createOrbResult({
    ...base,
    status: "succeeded",
    exitCode: 0,
    evidence: [{ kind: "test", passed: true }],
  });

test("versioned successful result", () => {
  const result = success();
  assert.equal(result.version, 1);
  assert.equal(result.status, "succeeded");
  assert.equal(result.resumeRequired, false);
});

test("queued operation requires continuation", () => {
  const result = createOrbResult({
    ...base,
    status: "queued",
  });

  assert.equal(result.resumeRequired, true);
  assert.equal(result.exitCode, null);
});

test("running operation is not terminal", () => {
  assert.equal(isTerminal("running"), false);
  assert.equal(isTerminal("succeeded"), true);
});

test("success without evidence is rejected", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "succeeded",
      }),
    /evidence/,
  );
});

test("success with failing exit code is rejected", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "succeeded",
        exitCode: 1,
        evidence: [{}],
      }),
    /exit code/,
  );
});

test("failure requires typed error", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "failed",
      }),
    /requires error/,
  );
});

test("typed retryable error preserves exit code", () => {
  const result = createOrbResult({
    ...base,
    status: "failed",
    exitCode: 124,
    error: new OrbProtocolError("TIMEOUT", "Execution timed out", {
      retryable: true,
    }),
  });

  assert.equal(result.retryable, true);
  assert.equal(result.exitCode, 124);
  assert.equal(result.error.code, "TIMEOUT");
});

test("ambiguous outcomes require reconciliation", () => {
  const result = createOrbResult({
    ...base,
    status: "failed",
    error: new OrbProtocolError(
      "AMBIGUOUS_OUTCOME",
      "External result unavailable",
      { outcomeConfirmed: false },
    ),
  });

  assert.equal(result.resumeRequired, true);
});

test("ambiguous outcomes cannot disable reconciliation", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "failed",
        resumeRequired: false,
        error: new OrbProtocolError("AMBIGUOUS_OUTCOME", "Unknown outcome", {
          outcomeConfirmed: false,
        }),
      }),
    /reconciliation/,
  );
});

test("nonterminal operations cannot disable continuation", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "running",
        resumeRequired: false,
      }),
    /continuation/,
  );
});

test("invalid status is rejected", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "unknown",
      }),
    /status/,
  );
});

test("invalid operation identifier is rejected", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        operationId: "",
        status: "queued",
      }),
    /operationId/,
  );
});

test("negative duration is rejected", () => {
  assert.throws(
    () =>
      createOrbResult({
        ...base,
        status: "queued",
        durationMs: -1,
      }),
    /durationMs/,
  );
});

test("unknown protocol version is rejected", () => {
  assert.throws(
    () =>
      assertOrbResult({
        ...success(),
        version: 99,
      }),
    /version/,
  );
});

test("JSON serialization round trip", () => {
  const result = success();
  const decoded = parseOrbResult(serializeOrbResult(result));
  assert.equal(decoded.operationId, result.operationId);
  assert.equal(decoded.status, result.status);
});

test("nested sensitive fields are redacted", () => {
  const result = redact({
    authorization: "Bearer private-value",
    nested: {
      password: "private-password",
      value: "ordinary",
    },
  });

  assert.equal(result.authorization, "[REDACTED]");
  assert.equal(result.nested.password, "[REDACTED]");
  assert.equal(result.nested.value, "ordinary");
});

test("embedded bearer credentials are redacted", () => {
  const result = redact({
    message: "Request used Bearer private-value",
  });

  assert.ok(!result.message.includes("private-value"));
});

test("circular data is safely represented", () => {
  const value = {};
  value.self = value;

  assert.equal(redact(value).self, "[CIRCULAR]");
});

test("shared references are not mistaken for cycles", () => {
  const shared = { value: 42 };
  const result = redact({ a: shared, b: shared });

  assert.equal(result.a.value, 42);
  assert.equal(result.b.value, 42);
});

test("unexpected errors do not leak internal details", () => {
  const result = normalizeError(new Error("private internal information"));

  assert.equal(result.code, "INTERNAL_FAILURE");
  assert.equal(result.outcomeConfirmed, false);
  assert.ok(!result.message.includes("private"));
});

test("invalid error codes are rejected", () => {
  assert.throws(
    () => new OrbProtocolError("NOT_A_CODE", "Invalid error"),
    /Unknown/,
  );
});

test("diagnostic provenance is preserved", () => {
  const result = createOrbResult({
    ...base,
    status: "running",
    diagnostics: [
      {
        engine: "typescript",
        rule: "TS2322",
        file: "src/index.ts",
        line: 42,
      },
    ],
  });

  assert.equal(result.diagnostics[0].engine, "typescript");
  assert.equal(result.diagnostics[0].rule, "TS2322");
  assert.equal(result.diagnostics[0].line, 42);
});

test("cursor pagination survives serialization", () => {
  const result = createOrbResult({
    ...base,
    status: "running",
    nextCursor: "events:42",
  });

  assert.equal(
    parseOrbResult(serializeOrbResult(result)).nextCursor,
    "events:42",
  );
});

test("inconsistent retry flags are rejected", () => {
  const result = createOrbResult({
    ...base,
    status: "failed",
    error: new OrbProtocolError("TIMEOUT", "Timeout"),
  });

  assert.throws(
    () =>
      assertOrbResult({
        ...result,
        retryable: true,
      }),
    /retryable/,
  );
});
