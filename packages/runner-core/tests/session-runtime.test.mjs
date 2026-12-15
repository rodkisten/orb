import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";

import {
  readSessionInput,
  runSessionCommand,
  MAX_SESSION_PATCH_BYTES,
} from "../src/session-runtime.mjs";

const baseSha = "a".repeat(40);

const digest = (value) => createHash("sha256").update(value).digest("hex");

function fixture(overrides = {}) {
  const calls = [];
  const checkpoint = Buffer.from("previous");
  const next = Buffer.from("next");

  const options = {
    cwd: "/scratch",
    baseSha,
    checkpoint,
    checkpointSha256: digest(checkpoint),
    argv: ["pnpm", "typecheck"],
    restore: async (input) => {
      calls.push(["restore", input]);
    },
    execute: async (input) => {
      calls.push(["execute", input]);
      return 0;
    },
    generate: async (input) => {
      calls.push(["generate", input]);
      return next;
    },
    ...overrides,
  };

  return {
    calls,
    options,
    next,
    run: () => runSessionCommand(options),
  };
}

test("reads binary checkpoint input without transformation", async () => {
  const input = Buffer.from([0, 255, 128, 10, 0]);

  const result = await readSessionInput(
    Readable.from([input.subarray(0, 2), input.subarray(2)]),
  );

  assert.deepEqual(result, input);
});

test("accepts empty checkpoint input", async () => {
  const result = await readSessionInput(Readable.from([]));

  assert.equal(result.length, 0);
});

test("rejects input above configured limit", async () => {
  await assert.rejects(
    readSessionInput(Readable.from([Buffer.alloc(4), Buffer.alloc(5)]), 8),
    /Session input limit exceeded/,
  );
});

test("rejects invalid input limits", async () => {
  for (const limit of [0, -1, MAX_SESSION_PATCH_BYTES + 1]) {
    await assert.rejects(
      readSessionInput(Readable.from([]), limit),
      /Invalid session input limit/,
    );
  }
});

test("restores before execution and captures afterward", async () => {
  const f = fixture();

  const result = await f.run();

  assert.deepEqual(
    f.calls.map(([stage]) => stage),
    ["restore", "execute", "generate"],
  );

  assert.deepEqual(result.checkpoint, f.next);
  assert.equal(result.exitCode, 0);
  assert.equal(result.sha256, digest(f.next));
});

test("preserves exact command arguments", async () => {
  const argv = [
    "node",
    "-e",
    'console.log("hello world")',
    "",
    "$HOME",
    "a\nb",
  ];

  const f = fixture({ argv });

  await f.run();

  assert.deepEqual(f.calls[1][1].argv, argv);
});

test("passes original base SHA to restore and capture", async () => {
  const f = fixture();

  await f.run();

  assert.equal(f.calls[0][1].baseSha, baseSha);
  assert.equal(f.calls[2][1].baseSha, baseSha);
});

test("rejects mutable base revisions", async () => {
  const f = fixture({ baseSha: "main" });

  await assert.rejects(f.run(), /Immutable base SHA required/);

  assert.equal(f.calls.length, 0);
});

test("rejects malformed command arguments", async () => {
  for (const argv of [
    [],
    [""],
    ["--privileged"],
    ["node", "a\0b"],
    ["node", null],
    Array(65).fill("node"),
  ]) {
    const f = fixture({ argv });

    await assert.rejects(f.run(), /Invalid session command/);

    assert.equal(f.calls.length, 0);
  }
});

test("rejects invalid checkpoint checksum before execution", async () => {
  const f = fixture({
    checkpointSha256: "0".repeat(64),
  });

  await assert.rejects(f.run(), /Checkpoint integrity mismatch/);

  assert.equal(f.calls.length, 0);
});

test("does not execute when restoration fails", async () => {
  const f = fixture({
    restore: async () => {
      throw new Error("Restore failed");
    },
  });

  await assert.rejects(f.run(), /Restore failed/);

  assert.equal(f.calls.length, 0);
});

test("failed commands do not publish checkpoints", async () => {
  const f = fixture({
    execute: async () => 17,
  });

  const result = await f.run();

  assert.equal(result.exitCode, 17);
  assert.equal(result.checkpoint, null);

  assert.ok(!f.calls.some(([stage]) => stage === "generate"));
});

test("execution exceptions do not generate checkpoints", async () => {
  const f = fixture({
    execute: async () => {
      throw new Error("Execution failed");
    },
  });

  await assert.rejects(f.run(), /Execution failed/);

  assert.ok(!f.calls.some(([stage]) => stage === "generate"));
});

test("rejects oversized generated checkpoints", async () => {
  const f = fixture({
    generate: async () => Buffer.alloc(MAX_SESSION_PATCH_BYTES + 1),
  });

  await assert.rejects(f.run(), /Invalid generated checkpoint/);
});

test("successful empty checkpoints remain valid", async () => {
  const f = fixture({
    generate: async () => Buffer.alloc(0),
  });

  const result = await f.run();

  assert.equal(result.exitCode, 0);
  assert.equal(result.bytes, 0);
  assert.equal(result.sha256, digest(Buffer.alloc(0)));
});
