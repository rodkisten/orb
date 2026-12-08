import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyPublication,
  deliveryDigest,
} from "../src/mcp/delivery-coordinator.ts";

const operationId = "delivery-test-001";
const sha = "a".repeat(40);

const response = (value, isError = false) => ({
  isError,
  content: [
    {
      type: "text",
      text: JSON.stringify(value),
    },
  ],
});

test("accepts confirmed publication", () => {
  assert.deepEqual(
    classifyPublication(response({ sha, operationId }), operationId),
    {
      state: "published",
      sha,
    },
  );
});

test("accepts recovered publication", () => {
  assert.equal(
    classifyPublication(
      response({ sha, operationId, recovered: true }),
      operationId,
    ).state,
    "published",
  );
});

test("accepts resumed publication", () => {
  assert.equal(
    classifyPublication(
      response({ sha, operationId, resumed: true }),
      operationId,
    ).state,
    "published",
  );
});

test("prepared candidate is never publication", () => {
  assert.equal(
    classifyPublication(
      response({
        operationId,
        commitSha: sha,
        resumePrepared: true,
        code: "ORB_QUALITY_GATE_PENDING",
      }),
      operationId,
    ).state,
    "pending",
  );
});

test("formatter reprepare remains pending", () => {
  assert.equal(
    classifyPublication(
      response({
        operationId,
        commitSha: sha,
        resumePrepared: true,
        code: "ORB_QUALITY_GATE_FORMAT_APPLIED",
      }),
      operationId,
    ).state,
    "pending",
  );
});

test("failed quality gate is terminal", () => {
  assert.equal(
    classifyPublication(
      response(
        {
          operationId,
          code: "ORB_QUALITY_GATE_FAILED",
        },
        true,
      ),
      operationId,
    ).state,
    "failed",
  );
});

test("transport failure never confirms publication", () => {
  assert.equal(
    classifyPublication(response({ sha, operationId }, true), operationId)
      .state,
    "unconfirmed",
  );
});

test("rejects another operation identity", () => {
  assert.equal(
    classifyPublication(
      response({ sha, operationId: "another-operation" }),
      operationId,
    ).state,
    "unconfirmed",
  );
});

test("rejects contradictory publication response", () => {
  assert.equal(
    classifyPublication(
      response({ sha, operationId, error: "unknown" }),
      operationId,
    ).state,
    "unconfirmed",
  );
});

test("rejects malformed and missing SHA", () => {
  for (const value of [null, "", "main", "a".repeat(39)]) {
    assert.equal(
      classifyPublication(response({ sha: value, operationId }), operationId)
        .state,
      "unconfirmed",
    );
  }
});

test("rejects malformed MCP responses", () => {
  for (const value of [
    null,
    {},
    { content: [] },
    { content: [{ type: "text", text: "invalid" }] },
  ]) {
    assert.equal(classifyPublication(value, operationId).state, "unconfirmed");
  }
});

test("digest binds immutable publication inputs", async () => {
  const input = {
    repository: "rodkisten/orb",
    id: "12345678-1234-4234-8234-123456789012",
    fingerprint: "b".repeat(64),
    message: "feat: example",
    operationId,
  };

  const digest = await deliveryDigest(input);

  assert.match(digest, /^[a-f0-9]{64}$/);

  assert.equal(
    digest,
    await deliveryDigest({
      ...input,
      repository: "RODKISTEN/ORB",
    }),
  );

  for (const change of [
    { fingerprint: "c".repeat(64) },
    { message: "different" },
    { operationId: "different-operation" },
    { allowDefaultBranch: true },
  ]) {
    assert.notEqual(digest, await deliveryDigest({ ...input, ...change }));
  }
});
