import test from "node:test";
import assert from "node:assert/strict";
import { openLogs } from "../src/logs.mjs";

test("bounded binary logs preserve streams and cursor ordering", () => {
  const logs = openLogs(":memory:");
  try {
    logs.append("job", "stdout", Buffer.from("hello"));
    logs.append("job", "stderr", Buffer.from("error"));
    const first = logs.read("job", 0, 1);
    assert.equal(first.hasMore, true);
    assert.equal(
      Buffer.from(first.events[0].data, "base64").toString(),
      "hello",
    );
    assert.equal(logs.read("job", first.nextCursor).events[0].stream, "stderr");
    assert.equal(logs.read("other").events.length, 0);
    assert.equal(
      logs.append("job", "stdout", Buffer.alloc(1024 * 1024)).truncated,
      true,
    );
    assert.equal(logs.append("job", "stdout", Buffer.from("x")).accepted, 0);
  } finally {
    logs.close();
  }
});
