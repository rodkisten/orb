import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rankRelationships } from './relationships.mjs';

test('ranks verified links above inferred co-change', () => {
  const result = rankRelationships([
    { target: 'a.ts', kind: 'co_change', verified: true },
    { target: 'b.ts', kind: 'import', verified: true },
  ]);
  assert.equal(result[0].target, 'b.ts');
  assert.equal(result[1].confirmed, false);
});

test('deduplicates evidence and separates entity types', () => {
  const item = {
    target: '42',
    kind: 'issue',
    targetType: 'issue',
    verified: true,
  };
  const result = rankRelationships([
    item,
    item,
    { ...item, kind: 'pull_request', targetType: 'pull_request' },
  ]);
  assert.equal(result.length, 2);
  assert.ok(result.every((entry) => entry.evidence.length === 1));
});
