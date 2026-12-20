import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createBrowserEngine } from "./browser-engine.mjs";

function fixture() {
  const calls = [];
  const page = {
    url: () => "https://example.com",
    title: async () => "Example",
    goto: async (...args) => calls.push(["goto", ...args]),
    bringToFront: async () => calls.push(["activate"]),
  };
  const session = Object.assign(new EventEmitter(), {
    send: async (...args) => calls.push(args),
    detach: async () => calls.push(["detach"]),
  });
  const engine = createBrowserEngine({
    pages: () => [page],
    newCDPSession: async () => session,
  });
  return { engine, calls, session };
}

test("stable tab identity and validated navigation", async () => {
  const { engine, calls } = fixture();
  const [tab] = await engine.tabs();
  assert.equal((await engine.tabs())[0].id, tab.id);
  await assert.rejects(engine.navigate(tab.id, "file:///etc/passwd"));
  await engine.navigate(tab.id, "https://example.org");
  assert.equal(calls[0][0], "goto");
});

test("scroll sends wheel without a pressed button", async () => {
  const { engine, calls } = fixture();
  const [tab] = await engine.tabs();
  await engine.scroll(tab.id, { x: 10, y: 20, deltaY: 120 });
  assert.equal(calls[0][0], "Input.dispatchMouseEvent");
  assert.equal(calls[0][1].buttons, 0);
  assert.equal(calls[0][1].deltaY, 120);
  await assert.rejects(engine.scroll(tab.id, { x: NaN, y: 20 }));
  assert.deepEqual(calls[1], ["detach"]);
});

test("screencast acknowledges frames and detaches on stop", async () => {
  const { engine, calls, session } = fixture();
  const [tab] = await engine.tabs();
  const frames = [];
  const stop = await engine.screencast(tab.id, (frame) => frames.push(frame));
  session.emit("Page.screencastFrame", { sessionId: 1, data: "abc" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(frames[0].data, "abc");
  assert.deepEqual(calls[1], ["Page.screencastFrameAck", { sessionId: 1 }]);
  await stop();
  await stop();
  assert.equal(session.listenerCount("Page.screencastFrame"), 0);
  assert.deepEqual(calls.at(-1), ["detach"]);
});
