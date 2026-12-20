import { test } from "node:test";
import assert from "node:assert/strict";
import {
  workerDsn,
  workerRelease,
  safeWorkerFrame,
} from "../src/cloudflare.ts";

test("restricts telemetry to the configured Rustrak project", () => {
  const valid = "https://public@errors.migos.club/2";
  assert.equal(workerDsn(valid, 2), valid);
  for (const value of [
    valid + "?secret=x",
    valid + "#x",
    "https://public:secret@errors.migos.club/2",
    "https://public@other.example/2",
    "https://public@errors.migos.club/3",
  ]) {
    assert.equal(workerDsn(value, 2), undefined);
  }
  assert.equal(workerDsn(valid, 3), undefined);
});

test("retains only allowlisted stack frame fields", () => {
  const frame = safeWorkerFrame({
    filename: "worker.js",
    abs_path: "https://private.example/path",
    function: "fetch",
    lineno: 42,
    vars: { secret: "private" },
  });
  assert.equal(frame.filename, "worker.js");
  assert.equal(frame.abs_path, undefined);
  assert.equal(frame.lineno, 42);
  assert.equal("vars" in frame, false);
  assert.equal(workerRelease("a".repeat(40)), "a".repeat(40));
  assert.equal(workerRelease("private"), undefined);
});
