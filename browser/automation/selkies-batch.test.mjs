import test from "node:test";
import assert from "node:assert/strict";

import {
  validateBatch,
  safeUrl,
  redact,
  runBatch,
} from "./selkies-batch.mjs";

test("valid batch accepted", () => {
  const input = {
    steps: [
      { action: "open" },
      {
        action: "navigate",
        url: "https://example.com/",
      },
      { action: "snapshot" },
      { action: "close" },
    ],
  };

  assert.equal(validateBatch(input), input);
});

test("arbitrary evaluation rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{ action: "evaluate" }],
  }));
});

test("file navigation rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{
      action: "navigate",
      url: "file:///etc/passwd",
    }],
  }));
});

test("embedded credentials rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{
      action: "navigate",
      url: "https://user:secret@example.com",
    }],
  }));
});

test("oversized batch rejected", () => {
  assert.throws(() => validateBatch({
    steps: Array.from(
      { length: 25 },
      () => ({ action: "tabs" }),
    ),
  }));
});

test("unbounded wait rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{ action: "wait", ms: 999999 }],
  }));
});

test("invalid element ref rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{ action: "click", ref: -1 }],
  }));
});

test("unsupported keyboard shortcut rejected", () => {
  assert.throws(() => validateBatch({
    steps: [{
      action: "press",
      ref: 1,
      key: "Control+W",
    }],
  }));
});

test("URL query and fragment removed", () => {
  assert.equal(
    safeUrl("https://example.com/path?token=x#secret"),
    "https://example.com/path",
  );
});

test("bearer tokens redacted", () => {
  assert.equal(
    redact("Bearer secret-token"),
    "Bearer [redacted]",
  );
});

test("existing user tabs are not closed", async () => {
  let closed = false;

  const context = {
    pages: () => [{
      url: () => "https://example.com",
      title: async () => "Existing tab",
      close: async () => {
        closed = true;
      },
    }],
  };

  const result = await runBatch(context, {
    steps: [{ action: "tabs" }],
  });

  assert.equal(result.ok, true);
  assert.equal(closed, false);
});

test("mutating action requires owned tab", async () => {
  const result = await runBatch({
    pages: () => [],
  }, {
    steps: [{
      action: "navigate",
      url: "https://example.com",
    }],
  });

  assert.equal(result.ok, false);
});
