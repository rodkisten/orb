import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPersistentRegistry } from './persistent-registry.mjs';
import { normalizeContract } from './contract-registry.mjs';
import { observeNetwork } from './network-contract.mjs';

const contract = {
  operation: 'HomeTimeline',
  queryId: 'abc',
  endpoint: 'https://x.com/i/api/graphql/abc/HomeTimeline',
  method: 'GET',
  variables: ['count'],
  features: [],
};

test('accepts real GraphQL prefixes and rejects arbitrary prefixes', () => {
  assert.ok(normalizeContract(contract));
  assert.equal(
    normalizeContract({
      ...contract,
      endpoint: 'https://x.com/other/graphql/abc/HomeTimeline',
    }),
    null,
  );
  assert.equal(
    normalizeContract({
      ...contract,
      operation: ['HomeTimeline'],
    }),
    null,
  );
});

test('observer persists normalized metadata without payload values', () => {
  const registry = createPersistentRegistry(':memory:');
  const session = new EventEmitter();
  const observer = observeNetwork(session, {
    onContract: registry.observe,
  });

  try {
    session.emit('Network.requestWillBeSent', {
      requestId: 'synthetic',
      request: {
        url: contract.endpoint,
        method: 'GET',
        postData: JSON.stringify({
          variables: { count: 'private-value' },
        }),
      },
    });

    assert.equal(registry.summary().versions, 1);
    assert.doesNotMatch(JSON.stringify(registry.page()), /private-value/);

    observer.close();
    assert.equal(registry.summary().versions, 1);
  } finally {
    registry.close();
  }
});

test('persistent registry survives service restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prisma-registry-'));
  const path = join(dir, 'registry.sqlite');

  try {
    let registry = createPersistentRegistry(path);
    registry.observe(contract);
    registry.close();

    registry = createPersistentRegistry(path);
    try {
      assert.equal(registry.summary().versions, 1);
      assert.equal(registry.page().entries[0].observations, 1);
    } finally {
      registry.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt storage is preserved and reported unavailable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prisma-corrupt-'));
  const path = join(dir, 'registry.sqlite');

  try {
    writeFileSync(path, 'synthetic-corrupt-database');
    const registry = createPersistentRegistry(path);

    try {
      assert.equal(registry.health().state, 'unavailable');
      assert.equal(registry.observe(contract), null);
      assert.equal(readFileSync(path, 'utf8'), 'synthetic-corrupt-database');
    } finally {
      registry.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two database connections preserve observations', () => {
  const dir = mkdtempSync(join(tmpdir(), 'prisma-shared-'));
  const path = join(dir, 'registry.sqlite');

  try {
    const first = createPersistentRegistry(path);
    const second = createPersistentRegistry(path);

    try {
      first.observe(contract);
      second.observe(contract);
      first.observe(contract);

      assert.equal(second.page().entries[0].observations, 3);
    } finally {
      first.close();
      second.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pagination is bounded and rejects invalid indices', () => {
  const registry = createPersistentRegistry(':memory:');

  try {
    for (let i = 0; i < 25; i++) {
      registry.observe({
        ...contract,
        operation: `Operation${i}`,
        endpoint: `https://x.com/i/api/graphql/abc/Operation${i}`,
      });
    }

    assert.equal(registry.summary().pages, 3);
    assert.equal(registry.page(0).entries.length, 10);
    assert.equal(registry.page(2).entries.length, 5);
    assert.throws(() => registry.page(-1));
  } finally {
    registry.close();
  }
});
