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

test("command lifecycle survives output truncation and concurrent jobs", () => {
  const logs = openLogs(":memory:");
  try {
    const start = {
      type: "command.started",
      commandId: "a",
      argv: ["pnpm", "test"],
      cwd: "/scratch",
    };
    logs.command("one", start);
    logs.command("two", { ...start, commandId: "b" });
    logs.append("one", "stdout", Buffer.alloc(1024 * 1024), {
      type: "command.output",
      commandId: "a",
    });
    logs.command("one", {
      type: "command.finished",
      commandId: "a",
      exitCode: 1,
      durationMs: 42,
    });
    const tail = logs.tail(0);
    assert.equal(tail.events.at(-1).type, "command.finished");
    assert.equal(tail.events.at(-1).exitCode, 1);
    assert.equal(logs.read("two").events[0].commandId, "b");
    assert.deepEqual(logs.read("one", 0, 1).events[0].argv, start.argv);
  } finally {
    logs.close();
  }
});
