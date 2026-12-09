import test from "node:test";
import assert from "node:assert/strict";
import { runAbortableProcess } from "../src/abortable-process.mjs";

const node = process.execPath;

test("successful subprocess completes normally", async () => {
  await runAbortableProcess(node, ["-e", "process.exit(0)"]);
});

test("nonzero exit preserves bounded diagnostics", async () => {
  await assert.rejects(
    runAbortableProcess(node, [
      "-e",
      "console.error('diagnostic'); process.exit(7)",
    ]),
    (error) => {
      assert.equal(error.code, 7);
      assert.match(error.stderr, /diagnostic/);

      return true;
    },
  );
});

test("already aborted signal prevents execution", async () => {
  const controller = new AbortController();

  controller.abort();

  await assert.rejects(
    runAbortableProcess("/nonexistent", [], {
      signal: controller.signal,
    }),
    { name: "AbortError" },
  );
});

test("timeout terminates a running subprocess", async () => {
  await assert.rejects(
    runAbortableProcess(node, ["-e", "setInterval(() => {}, 1000)"], {
      timeout: 200,
      graceMs: 100,
    }),
    (error) => {
      assert.equal(error.name, "TimeoutError");
      assert.equal(error.killed, true);
      assert.equal(error.signal, "SIGTERM");

      return true;
    },
  );
});

test("uncooperative subprocess escalates to SIGKILL", async () => {
  await assert.rejects(
    runAbortableProcess(
      node,
      [
        "-e",
        `process.on("SIGTERM", () => {
          console.error("SIGTERM ignored");
        });
        setInterval(() => {}, 1000);`,
      ],
      { timeout: 1000, graceMs: 200 },
    ),
    (error) => {
      assert.equal(error.name, "TimeoutError");
      assert.equal(error.signal, "SIGKILL");
      assert.match(error.stderr, /SIGTERM ignored/);

      return true;
    },
  );
});

test("external cancellation terminates subprocess", async () => {
  const controller = new AbortController();
  const pending = runAbortableProcess(
    node,
    ["-e", "setInterval(() => {}, 1000)"],
    {
      signal: controller.signal,
      timeout: 5000,
      graceMs: 100,
    },
  );
  const timer = setTimeout(() => controller.abort(), 200);

  try {
    await assert.rejects(pending, { name: "AbortError" });
  } finally {
    clearTimeout(timer);
  }
});

test("stderr capture respects configured output limit", async () => {
  await assert.rejects(
    runAbortableProcess(
      node,
      ["-e", "process.stderr.write('x'.repeat(8192))"],
      {
        maxBuffer: 1024,
      },
    ),
    (error) => {
      assert.match(error.message, /output limit/);
      assert.ok(Buffer.byteLength(error.stderr) <= 1024);

      return true;
    },
  );
});

test("missing executable rejects without hanging", async () => {
  await assert.rejects(
    runAbortableProcess("/nonexistent/orb-test", [], {
      timeout: 1000,
    }),
  );
});
