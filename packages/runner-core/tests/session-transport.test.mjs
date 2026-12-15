import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  createSessionTransport,
  createSessionCapture,
  sessionRuntimeArguments,
} from "../src/session-transport.mjs";

import { containerArguments, executePreparedImage } from "../src/executor.mjs";

import { createExecutionPlan } from "../src/index.mjs";

const repository = "rodkisten/orb";
const sha = "a".repeat(40);
const allowedRepositories = [repository];

const image = "sha256:" + "b".repeat(64);
const name = "orb-run-12345678-1234-1234-1234-123456789abc";

const input = {
  repository,
  sha,
  task: "dev-exec-patch",
  args: ["node", "-e", 'console.log("hello")'],
};

const plan = createExecutionPlan(input, allowedRepositories);

const validPatch = Buffer.from(
  [
    "diff --git a/example.txt b/example.txt",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/example.txt",
    "@@ -0,0 +1 @@",
    "+hello",
    "",
  ].join("\n"),
);

test("creates binary-safe checkpoint transport", () => {
  const original = Buffer.from([0, 255, 128, 10]);

  const result = createSessionTransport(original);

  assert.deepEqual(result.payload, original);

  assert.equal(
    result.sha256,
    createHash("sha256").update(original).digest("hex"),
  );
});

test("transport copies mutable input", () => {
  const original = Buffer.from("original");

  const result = createSessionTransport(original);

  original.fill(0);

  assert.equal(result.payload.toString(), "original");
});

test("rejects oversized or invalid transport input", () => {
  assert.throws(
    () => createSessionTransport("invalid"),
    /Invalid session checkpoint/,
  );

  assert.throws(
    () => createSessionTransport(Buffer.alloc(8 * 1024 * 1024 + 1)),
    /Session checkpoint limit exceeded/,
  );
});

test("empty initial checkpoint is supported", () => {
  const result = createSessionTransport(Buffer.alloc(0));

  assert.equal(result.payload.length, 0);

  assert.equal(
    result.sha256,
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
});

test("constructs exact trusted runtime argv", () => {
  const transport = createSessionTransport(validPatch);

  assert.deepEqual(sessionRuntimeArguments(plan, transport), [
    "node",
    "/opt/orb-tools/dev-session-exec.mjs",
    sha,
    transport.sha256,
    ...plan.argv,
  ]);
});

test("session runtime rejects unrelated tasks", () => {
  const transport = createSessionTransport(validPatch);

  assert.throws(
    () =>
      sessionRuntimeArguments(
        {
          ...plan,
          task: "test",
        },
        transport,
      ),
    /Invalid session execution plan/,
  );
});

test("session runtime rejects malformed checksum", () => {
  assert.throws(
    () =>
      sessionRuntimeArguments(plan, {
        sha256: "invalid",
      }),
    /Invalid session transport checksum/,
  );
});

test("session containers enable stdin without allocating TTY", () => {
  const args = containerArguments(
    plan,
    image,
    name,
    createSessionTransport(validPatch),
  );

  assert.ok(args.includes("--interactive"));
  assert.ok(!args.includes("--tty"));
  assert.ok(!args.includes("-t"));
});

test("session containers retain all isolation controls", () => {
  const args = containerArguments(
    plan,
    image,
    name,
    createSessionTransport(validPatch),
  );

  for (const flag of [
    "--rm",
    "--pull=never",
    "--network=none",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory",
    "--memory-swap",
    "--cpus",
    "--pids-limit",
    "--tmpfs",
    "10001:10001",
  ]) {
    assert.ok(args.includes(flag), flag);
  }

  for (const flag of ["--privileged", "--mount", "--volume", "-v"]) {
    assert.ok(!args.includes(flag), flag);
  }
});

test("ordinary patch execution remains non-interactive", () => {
  const args = containerArguments(plan, image, name);

  assert.ok(!args.includes("--interactive"));

  assert.ok(args.includes("/opt/orb-tools/dev-exec-patch.mjs"));

  assert.ok(!args.includes("/opt/orb-tools/dev-session-exec.mjs"));
});

test("captures and validates a complete checkpoint", async () => {
  const capture = createSessionCapture();

  capture.append(validPatch.subarray(0, 20));
  capture.append(validPatch.subarray(20));

  const result = await capture.finalize();

  assert.deepEqual(result.payload, validPatch);
});

test("capture rejects malformed patches", async () => {
  const capture = createSessionCapture();

  capture.append(Buffer.from("invalid patch"));

  await assert.rejects(capture.finalize(), /Invalid Git patch/);
});

test("capture overflow is terminal and notified once", async () => {
  let notifications = 0;

  const capture = createSessionCapture({
    maxBytes: 8,
    onOverflow: () => notifications++,
  });

  capture.append(Buffer.alloc(5));
  capture.append(Buffer.alloc(5));
  capture.append(Buffer.alloc(5));

  assert.equal(capture.overflow, true);
  assert.equal(notifications, 1);

  await assert.rejects(capture.finalize(), /Session checkpoint limit exceeded/);
});

test("empty captured checkpoint is valid", async () => {
  const capture = createSessionCapture();

  const result = await capture.finalize();

  assert.equal(result.payload.length, 0);
});

test("session execution rejects unrelated tasks before image resolution", async () => {
  let resolved = false;

  await assert.rejects(
    executePreparedImage(
      {
        repository,
        sha,
        task: "test",
      },
      {
        allowedRepositories,
        sessionCheckpoint: Buffer.alloc(0),
        resolvePreparedImage: async () => {
          resolved = true;
          return image;
        },
      },
    ),
    /Invalid session execution plan/,
  );

  assert.equal(resolved, false);
});

test("pre-aborted session never starts a container", async () => {
  const controller = new AbortController();

  controller.abort();

  const result = await executePreparedImage(input, {
    allowedRepositories,
    sessionCheckpoint: Buffer.alloc(0),
    resolvePreparedImage: async () => image,
    signal: controller.signal,
  });

  assert.equal(result.status, "canceled");
  assert.equal(result.sessionCheckpoint, undefined);
});
