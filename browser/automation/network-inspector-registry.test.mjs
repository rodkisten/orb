import test from "node:test";
import assert from "node:assert/strict";
import { createNetworkInspector } from "./network-inspector-registry.mjs";

test("selected tab lifecycle and passive CDP commands", async () => {
  const commands = [];
  let closed = false;
  const inspector = createNetworkInspector({
    fetchTargets: async () => [
      {
        id: "abc",
        type: "page",
        webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/abc",
      },
    ],
    connect: async () => ({
      subscribe: () => () => {},
      send: async (method) => {
        commands.push(method);
      },
      close: () => {
        closed = true;
      },
    }),
  });
  const capture = await inspector.start({ tabId: "abc" });
  assert.equal(inspector.status(capture.id).stopped, false);
  await assert.rejects(inspector.start({ tabId: "abc" }));
  assert.equal(await inspector.stop(capture.id), true);
  assert.equal(closed, true);
  assert.equal(inspector.status(capture.id).stopped, true);
  assert.deepEqual(inspector.list(capture.id), { total: 0, items: [] });
  assert.equal(inspector.clear(capture.id), true);
  assert.equal(inspector.status(capture.id), null);
  assert.deepEqual(commands, ["Network.enable", "Network.disable"]);
  await inspector.close();
});

test("rejects untrusted debugger endpoint", async () => {
  const inspector = createNetworkInspector({
    fetchTargets: async () => [
      {
        id: "abc",
        type: "page",
        webSocketDebuggerUrl: "ws://example.com/devtools/page/abc",
      },
    ],
    connect: async () => {
      throw new Error("must not connect");
    },
  });
  await assert.rejects(inspector.start({ tabId: "abc" }), /Tab unavailable/);
});
