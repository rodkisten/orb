import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createNetworkInspector } from './network-inspector-registry.mjs';

test('stopped observers do not exhaust active capacity', async () => {
  const inspector = createNetworkInspector({
    maxCaptures: 1,

    fetchTargets: async () => [
      {
        id: 'tab1',
        type: 'page',
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab1',
      },
    ],

    connect: async () => {
      const emitter = new EventEmitter();

      return {
        subscribe() {
          return () => {};
        },

        on(event, listener) {
          emitter.on(event, listener);

          return () => emitter.off(event, listener);
        },

        off(event, listener) {
          emitter.off(event, listener);
        },

        async send() {
          return {};
        },

        close() {},
      };
    },
  });

  const ids = [];

  try {
    for (let index = 0; index < 24; index++) {
      const capture = await inspector.start({
        tabId: 'tab1',
      });

      ids.push(capture.id);

      assert.equal(inspector.activeCount(), 1);

      await assert.rejects(inspector.start({ tabId: 'tab1' }), /capacity/i);

      await inspector.stop(capture.id);

      assert.equal(inspector.activeCount(), 0);
      assert.equal(inspector.status(capture.id).stopped, true);
    }

    assert.equal(inspector.status(ids[0]), null);
    assert.ok(inspector.status(ids.at(-1)));
  } finally {
    await inspector.close();
  }
});
