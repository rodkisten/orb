import test from "node:test";
import assert from "node:assert/strict";
import { attachBrowserProtocol } from "./browser-protocol.mjs";

test("protocol serializes commands and rejects arbitrary CDP", async () => {
  const messages = [];
  const protocol = attachBrowserProtocol(
    { tabs: async () => ["tab"] },
    {
      bufferedAmount: 0,
      send: (value) => messages.push(JSON.parse(value)),
    },
  );
  assert.equal(protocol.receive("invalid"), false);
  assert.equal(
    protocol.receive(JSON.stringify({ id: "1", method: "tabs" })),
    true,
  );
  protocol.receive(JSON.stringify({ id: "2", method: "Runtime.evaluate" }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(messages, [
    { id: "1", ok: true, result: ["tab"] },
    { id: "2", ok: false, error: "Request failed" },
  ]);
  await protocol.close();
});

test("binary frames respect backpressure and stream closes", async () => {
  let frame;
  let stopped = 0;
  const messages = [];
  const transport = {
    bufferedAmount: 0,
    send: (value) => messages.push(value),
  };
  const protocol = attachBrowserProtocol(
    {
      screencast: async (_, callback) => {
        frame = callback;
        return async () => {
          stopped++;
        };
      },
    },
    transport,
  );
  protocol.receive(
    JSON.stringify({ id: "1", method: "stream.start", tab: "a" }),
  );
  await new Promise((resolve) => setImmediate(resolve));
  frame({ data: "YWJj" });
  transport.bufferedAmount = 1024 * 1024;
  frame({ data: "YWJj" });
  assert.equal(messages.length, 2);
  assert.deepEqual(messages[1], Buffer.from("abc"));
  await protocol.close();
  assert.equal(stopped, 1);
});
