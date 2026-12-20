import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyStoppedRunner } from "../src/recovery-preflight.mjs";

const stopped = () => "ActiveState=inactive\nMainPID=0\nControlPID=0\n";

test("accepts stopped runner with empty or removed cgroup", () => {
  verifyStoppedRunner({
    inspect: stopped,
    readEvents: () => "populated 0\nfrozen 0\n",
  });
  verifyStoppedRunner({
    inspect: stopped,
    readEvents: () => {
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    },
  });
});

test("rejects active service and residual process identifiers", () => {
  for (const output of [
    "ActiveState=active\nMainPID=0\nControlPID=0",
    "ActiveState=inactive\nMainPID=42\nControlPID=0",
    "ActiveState=inactive\nMainPID=0\nControlPID=42",
  ]) {
    assert.throws(
      () => verifyStoppedRunner({ inspect: () => output }),
      /not stopped/,
    );
  }
});

test("rejects populated or ambiguous cgroup evidence", () => {
  for (const output of ["populated 1", "", "populated 0\npopulated 1"]) {
    assert.throws(
      () =>
        verifyStoppedRunner({
          inspect: stopped,
          readEvents: () => output,
        }),
      /not confirmed empty/,
    );
  }
});

test("propagates inspection and permission failures", () => {
  assert.throws(
    () =>
      verifyStoppedRunner({
        inspect: () => {
          throw new Error("inspection failed");
        },
      }),
    /inspection failed/,
  );
  assert.throws(
    () =>
      verifyStoppedRunner({
        inspect: stopped,
        readEvents: () => {
          throw Object.assign(new Error("denied"), { code: "EACCES" });
        },
      }),
    /denied/,
  );
});
