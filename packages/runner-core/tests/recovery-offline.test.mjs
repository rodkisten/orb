import assert from "node:assert/strict";
import { test } from "node:test";
import { verifyOfflineExecutor } from "../src/recovery-offline.mjs";

const missing = () => {
  throw Object.assign(new Error("missing"), { code: "ENOENT" });
};
const defaults = {
  list: () => ["self", "42"],
  readStatus: () => "Uid:\t0\t0\t0\t0\n",
  inspectSocket: missing,
};

test("accepts absent socket and no executor processes", () => {
  verifyOfflineExecutor(defaults);
  verifyOfflineExecutor({ ...defaults, readStatus: missing });
});

test("rejects existing socket and every executor UID field", () => {
  assert.throws(
    () =>
      verifyOfflineExecutor({
        ...defaults,
        inspectSocket: () => ({}),
      }),
    /socket still exists/,
  );
  for (let i = 0; i < 4; i++) {
    const ids = ["0", "0", "0", "0"];
    ids[i] = "1001";
    assert.throws(
      () =>
        verifyOfflineExecutor({
          ...defaults,
          readStatus: () => "Uid:\t" + ids.join("\t") + "\n",
        }),
      /still has processes/,
    );
  }
});

test("rejects incomplete ownership evidence and permission errors", () => {
  assert.throws(
    () =>
      verifyOfflineExecutor({
        ...defaults,
        readStatus: () => "Name: unknown",
      }),
    /ownership unavailable/,
  );
  const denied = () => {
    throw Object.assign(new Error("denied"), { code: "EACCES" });
  };
  for (const key of ["inspectSocket", "readStatus", "list"]) {
    assert.throws(
      () => verifyOfflineExecutor({ ...defaults, [key]: denied }),
      /denied/,
    );
  }
});
