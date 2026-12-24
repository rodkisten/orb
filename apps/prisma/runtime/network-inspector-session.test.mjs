import test from "node:test";
import assert from "node:assert/strict";
import { createNetworkInspector } from "./network-inspector-registry.mjs";

const session = "11111111-1111-4111-8111-111111111111";

function harness({ tabIdFor = () => "abc" } = {}) {
  const commands = [];

  let closed = 0;

  const resolved = [];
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
        closed++;
      },
    }),
    resolveTabId: async (sessionId) => {
      resolved.push(sessionId);

      return tabIdFor(sessionId);
    },
  });

  return { inspector, commands, resolved, closed: () => closed };
}

test("start by session resolves the bound tab id and records the binding", async () => {
  const { inspector, resolved, commands } = harness();
  const capture = await inspector.start({ sessionId: session });

  assert.deepEqual(resolved, [session]);
  assert.equal(capture.tabId, "abc");
  assert.equal(capture.sessionId, session);
  assert.deepEqual(commands, ["Network.enable"]);
  // status by sessionId resolves the same capture.
  const status = inspector.status(session);

  assert.equal(status.id, capture.id);
  assert.equal(status.sessionId, session);
  assert.equal(status.stopped, false);
  await inspector.close();
});

test("a second capture on the same session is rejected (no aliasing)", async () => {
  const { inspector } = harness();

  await inspector.start({ sessionId: session });
  await assert.rejects(inspector.start({ sessionId: session }), /capacity/);
  await inspector.close();
});

test("an unresolved tab id fails closed with Tab unavailable", async () => {
  const { inspector } = harness({ tabIdFor: () => undefined });

  await assert.rejects(
    inspector.start({ sessionId: session }),
    /Tab unavailable/,
  );
  await inspector.close();
});

test("session capture is stopped and cleared by session id", async () => {
  const { inspector, closed } = harness();

  await inspector.start({ sessionId: session });
  assert.equal(await inspector.stop(session), true);
  assert.equal(closed(), 1);
  assert.equal(inspector.status(session).stopped, true);
  assert.equal(inspector.clear(session), true);
  assert.equal(inspector.status(session), null);
  await inspector.close();
});

test("raw tabId stays supported for backwards compatibility", async () => {
  const { inspector } = harness();
  const capture = await inspector.start({ tabId: "abc" });

  assert.equal(capture.tabId, "abc");
  assert.equal(capture.sessionId, undefined);
  await inspector.close();
});
