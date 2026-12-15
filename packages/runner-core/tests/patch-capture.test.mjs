import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPatchCapture } from "../src/patch-capture.mjs";
import { createExecutionPlan } from "../src/index.mjs";
import { containerArguments } from "../src/executor.mjs";

const jobId = "12345678-1234-1234-1234-123456789abc";
const repository = "rodkisten/orb";
const baseSha = "a".repeat(40);

async function fixture(fn) {
  const root = await mkdtemp(join(tmpdir(), "orb-capture-"));

  try {
    await fn({ root, jobId, repository, baseSha });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("capture publishes byte-exact chunked payload", async () => {
  await fixture(async (input) => {
    const capture = createPatchCapture();

    const payload = [
      "diff --git a/example.txt b/example.txt",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/example.txt",
      "@@ -0,0 +1 @@",
      "+hello",
      "",
    ].join("\n");

    const bytes = Buffer.from(payload);

    capture.append(bytes.subarray(0, 12));
    capture.append(bytes.subarray(12));

    const manifest = await capture.publish(input);

    assert.equal(manifest.kind, "git-patch");
    assert.equal(manifest.baseSha, baseSha);

    assert.equal(
      await readFile(join(input.root, jobId, "changes.patch"), "utf8"),
      payload,
    );
  });
});

test("capture overflow is terminal and notified once", async () => {
  await fixture(async (input) => {
    let notifications = 0;

    const capture = createPatchCapture({
      maxBytes: 4,
      onOverflow: () => notifications++,
    });

    capture.append(Buffer.from("1234"));
    capture.append(Buffer.from("5"));
    capture.append(Buffer.from("6"));

    assert.equal(capture.overflow, true);
    assert.equal(notifications, 1);

    await assert.rejects(capture.publish(input), /limit exceeded/);

    assert.deepEqual(await readdir(input.root), []);
  });
});

test("empty successful capture can be published", async () => {
  await fixture(async (input) => {
    const capture = createPatchCapture();

    const manifest = await capture.publish(input);

    assert.equal(manifest.bytes, 0);
  });
});

test("patch task invokes the trusted wrapper", () => {
  const argv = ["node", "-e", "console.log(42)"];

  const plan = createExecutionPlan(
    {
      repository,
      sha: baseSha,
      task: "dev-exec-patch",
      args: argv,
    },
    [repository],
  );

  const args = containerArguments(
    plan,
    "sha256:" + "b".repeat(64),
    "orb-run-1234",
  );

  assert.deepEqual(args.slice(-6), [
    "node",
    "/opt/orb-tools/dev-exec-patch.mjs",
    baseSha,
    ...argv,
  ]);

  assert.ok(args.includes("--network=none"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("--rm"));
  assert.ok(!args.includes("--privileged"));
  assert.ok(!args.includes("--volume"));
  assert.ok(!args.includes("--mount"));
});

test("ordinary developer execution remains unchanged", () => {
  const argv = ["node", "--version"];

  const plan = createExecutionPlan(
    {
      repository,
      sha: baseSha,
      task: "dev-exec",
      args: argv,
    },
    [repository],
  );

  const args = containerArguments(
    plan,
    "sha256:" + "b".repeat(64),
    "orb-run-1234",
  );

  assert.deepEqual(args.slice(-2), argv);
  assert.ok(!args.includes("/opt/orb-tools/dev-exec-patch.mjs"));
});
