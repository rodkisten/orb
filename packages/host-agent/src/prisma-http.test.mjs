import test from "node:test";
import assert from "node:assert/strict";

import {
  validatePrismaRequest,
  publicPrismaJob,
  handlePrismaRequest,
} from "./prisma-http.mjs";

test("valid batch accepted", () => {
  const input = {
    steps: [
      { action: "open" },
      { action: "navigate", url: "https://example.com/" },
      { action: "snapshot" },
      { action: "close" },
    ],
  };

  assert.deepEqual(validatePrismaRequest(input), input);
});

test("arbitrary evaluation rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [{ action: "evaluate", code: "1" }],
    }),
  );
});

test("unsupported URL rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [{ action: "navigate", url: "file:///tmp/a" }],
    }),
  );
});

test("credentials in URL rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [
        {
          action: "navigate",
          url: "https://user:password@example.com/",
        },
      ],
    }),
  );
});

test("unknown fields removed", () => {
  assert.deepEqual(
    validatePrismaRequest({
      steps: [{ action: "tabs", arbitrary: true }],
    }),
    { steps: [{ action: "tabs" }] },
  );
});

test("oversized text rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [
        {
          action: "fill",
          ref: 1,
          text: "x".repeat(4097),
        },
      ],
    }),
  );
});

test("invalid reference rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [{ action: "click", ref: 0 }],
    }),
  );
});

test("invalid wait rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [{ action: "wait", ms: 3001 }],
    }),
  );
});

test("invalid key rejected", () => {
  assert.throws(() =>
    validatePrismaRequest({
      steps: [
        {
          action: "press",
          ref: 1,
          key: "Control+L",
        },
      ],
    }),
  );
});

test("private payload never appears in status", () => {
  const job = publicPrismaJob({
    id: "example",
    exec_payload: '{"secret":"private"}',
    result: '{"ok":true}',
  });

  assert.equal(job.exec_payload, undefined);
  assert.deepEqual(job.result, { ok: true });
});

test("generic jobs cannot be read via Prisma", async () => {
  const id = "00000000-0000-0000-0000-000000000001";

  let status;

  await handlePrismaRequest(
    { method: "GET", resume() {} },
    (code) => {
      status = code;
    },
    new URL("http://localhost/prisma/jobs/" + id),
    {
      store: {
        get: () => ({ recipe: "exec" }),
      },
      worker: {},
      projects: new Map(),
    },
  );

  assert.equal(status, 404);
});
