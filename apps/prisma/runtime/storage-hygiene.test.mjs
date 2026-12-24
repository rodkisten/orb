import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtempSync, readdirSync, rmSync } from 'node:fs';

import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { openDomMemory } from './dom-memory.mjs';
import { createAsyncRegistry } from './async-registry.mjs';

test('in-memory DOM storage does not create a database file', () => {
  const db = openDomMemory(':memory:');

  try {
    assert.equal(db.summary().state, 'ready');
    assert.equal(db.summary().snapshots, 0);
  } finally {
    db.close();
  }
});

test('in-memory worker keeps DOM storage in memory', async () => {
  const before = readdirSync(process.cwd())
    .filter((name) => /\.sqlite(?:-|$)/.test(name))
    .sort();

  const registry = createAsyncRegistry(':memory:');

  try {
    const summary = await registry.domSummary();

    assert.equal(summary.state, 'ready');
    assert.equal(summary.snapshots, 0);
  } finally {
    await registry.close();
  }

  const after = readdirSync(process.cwd())
    .filter((name) => /\.sqlite(?:-|$)/.test(name))
    .sort();

  assert.deepEqual(after, before);
});

test('persistent worker confines databases to its storage directory', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'prisma-hygiene-'));

  const registry = createAsyncRegistry(join(dir, 'contracts.sqlite'));

  try {
    assert.equal((await registry.domSummary()).state, 'ready');
  } finally {
    await registry.close();
  }

  try {
    assert.ok(readdirSync(dir).includes('dom-memory.sqlite'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
