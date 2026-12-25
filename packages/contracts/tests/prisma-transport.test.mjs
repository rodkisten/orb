import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PROTOCOL_VERSION, validateRequest } from '../src/prisma/session-protocol.mjs';

import { createSessionClient } from '../src/prisma/session-client.mjs';

import { createSessionHostBridge } from '../src/prisma/session-host-bridge.mjs';

const names = ['session-client.mjs', 'session-protocol.mjs', 'session-host-bridge.mjs'];

const canonical = new URL('../src/prisma/', import.meta.url);

const distributions = [
  new URL('../../../apps/prisma/runtime/', import.meta.url),
  new URL('../../../apps/host-agent/src/prisma-transport/', import.meta.url),
];

test('canonical transport exposes the stable public contract', () => {
  assert.equal(PROTOCOL_VERSION, 1);
  assert.equal(typeof validateRequest, 'function');
  assert.equal(typeof createSessionClient, 'function');
  assert.equal(typeof createSessionHostBridge, 'function');
});

for (const name of names) {
  test(`transport distributions match canonical ${name}`, () => {
    const expected = readFileSync(new URL(name, canonical));

    for (const distribution of distributions) {
      assert.deepEqual(readFileSync(new URL(name, distribution)), expected);
    }
  });
}
