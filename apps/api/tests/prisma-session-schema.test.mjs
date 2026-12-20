import test from "node:test";
import assert from "node:assert/strict";
import {
  sessionAction,
  sessionBatch,
  sessionId,
} from "../src/mcp/prisma-session-schema.ts";

const id = "11111111-1111-4111-8111-111111111111";

test("scroll delta is bounded to +/-4096 for single actions", () => {
  assert.equal(
    sessionAction.safeParse({ action: "scroll", deltaY: 4096 }).success,
    true,
  );
  assert.equal(
    sessionAction.safeParse({ action: "scroll", deltaY: -4096 }).success,
    true,
  );
  assert.equal(
    sessionAction.safeParse({ action: "scroll", deltaY: 4097 }).success,
    false,
  );
  assert.equal(
    sessionAction.safeParse({ action: "scroll", deltaY: -4097 }).success,
    false,
  );
  assert.equal(
    sessionAction.safeParse({ action: "scroll", deltaY: 1.5 }).success,
    false,
  );
});

test("wait duration is bounded to 0..10000ms", () => {
  assert.equal(
    sessionAction.safeParse({ action: "wait", ms: 0 }).success,
    true,
  );
  assert.equal(
    sessionAction.safeParse({ action: "wait", ms: 10000 }).success,
    true,
  );
  assert.equal(
    sessionAction.safeParse({ action: "wait", ms: 10001 }).success,
    false,
  );
  assert.equal(
    sessionAction.safeParse({ action: "wait", ms: -1 }).success,
    false,
  );
});

test("navigate rejects unsupported schemes and embedded credentials", () => {
  assert.equal(
    sessionAction.safeParse({
      action: "navigate",
      url: "https://example.com/path",
    }).success,
    true,
  );
  assert.equal(
    sessionAction.safeParse({ action: "navigate", url: "javascript:alert(1)" })
      .success,
    false,
  );
  assert.equal(
    sessionAction.safeParse({
      action: "navigate",
      url: "https://user:pass@example.com",
    }).success,
    false,
  );
});

test("batch accepts the safe action set and is bounded", () => {
  assert.equal(
    sessionBatch.safeParse({
      sessionId: id,
      steps: [
        { action: "navigate", url: "https://example.com" },
        { action: "wait", ms: 250 },
        { action: "scroll", deltaY: 300 },
        { action: "activate" },
        { action: "snapshot" },
      ],
    }).success,
    true,
  );
  // Empty / oversized.
  assert.equal(
    sessionBatch.safeParse({ sessionId: id, steps: [] }).success,
    false,
  );
  assert.equal(
    sessionBatch.safeParse({
      sessionId: id,
      steps: Array.from({ length: 33 }, () => ({ action: "activate" })),
    }).success,
    false,
  );
});

test("batch rejects element-targeted actions and unknown fields", () => {
  assert.equal(
    sessionBatch.safeParse({
      sessionId: id,
      steps: [{ action: "click", ref: "e1", token: id }],
    }).success,
    false,
  );
  assert.equal(
    sessionBatch.safeParse({
      sessionId: id,
      steps: [{ action: "activate", extra: true }],
    }).success,
    false,
  );
  // Requires a valid session identity.
  assert.equal(
    sessionBatch.safeParse({ sessionId: "nope", steps: [] }).success,
    false,
  );
  assert.equal(sessionId.safeParse(id).success, true);
});
