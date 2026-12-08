import assert from "node:assert/strict";
import { test } from "node:test";
import { createPulse } from "./pulse.ts";

test("correlates asynchronous nested spans", async () => {
  const events = [];
  const pulse = createPulse((event) => events.push(event));
  await pulse.withTrace(async () => {
    await pulse.withSpan(async () => {
      await Promise.resolve();
      pulse.record("github.transport", performance.now(), 200);
      pulse.record("mcp.tool", performance.now(), 200);
    });
    pulse.record("mcp.transport", performance.now(), 200);
  });
  assert.equal(events.length, 3);
  assert.equal(events[0].traceId, events[2].traceId);
  assert.equal(events[0].parentSpanId, events[1].spanId);
  assert.equal(events[1].parentSpanId, events[2].spanId);
});

test("sink failures do not interrupt operations", () => {
  const pulse = createPulse(() => {
    throw new Error("offline");
  });
  assert.doesNotThrow(() => pulse.record("mcp.tool", performance.now(), null));
});
