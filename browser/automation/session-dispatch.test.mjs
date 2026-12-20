import test from "node:test";
import assert from "node:assert/strict";
import { createSessionDispatcher } from "./session-dispatch.mjs";

const sessionId = "11111111-1111-4111-8111-111111111111";

function fakeDaemon() {
  const ran = [];

  return {
    ran,
    async run(id, operation) {
      ran.push(id);
      // Provide a minimal page/signal to the operation.
      const page = {
        gotos: [],
        async goto(url) {
          this.gotos.push(url);
        },
        async bringToFront() {},
        mouse: { async wheel() {} },
        locator() {
          return {
            async ariaSnapshot() {
              return "body";
            },
          };
        },
      };

      return operation(page, new AbortController().signal);
    },
  };
}

function envelope(operation, params) {
  return { version: 1, id: "req", operation, params };
}

test("session.batch dispatches to daemon.run under a single lock", async () => {
  const daemon = fakeDaemon();
  const dispatch = createSessionDispatcher(daemon);
  const result = await dispatch(
    envelope("session.batch", {
      sessionId,
      steps: [
        { action: "navigate", url: "https://example.com" },
        { action: "activate" },
      ],
    }),
  );
  // Exactly one session lock acquisition for the whole batch.
  assert.deepEqual(daemon.ran, [sessionId]);
  assert.equal(result.results.length, 2);
  assert.deepEqual(result.results[0], { navigated: true });
  assert.deepEqual(result.results[1], { activated: true });
});

test("session.batch rejects an invalid envelope before touching the daemon", async () => {
  const daemon = fakeDaemon();
  const dispatch = createSessionDispatcher(daemon);

  await assert.rejects(
    dispatch(envelope("session.batch", { sessionId, steps: [] })),
  );
  assert.deepEqual(daemon.ran, []);
});
