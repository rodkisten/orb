import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

import {
  canonicalPostIdentity,
  collectDomSnapshot,
  serializeDomSnapshot,
} from './session-mosaico-capture-dom.mjs';

function emptyDocument() {
  return {
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

test('DOM snapshot serialization is self-contained', () => {
  const root = emptyDocument();

  const snapshot = runInNewContext(serializeDomSnapshot());

  const actual = snapshot(canonicalPostIdentity, root);

  const expected = collectDomSnapshot(canonicalPostIdentity, root);

  assert.equal(JSON.stringify(actual), JSON.stringify(expected));
});

test('serialized snapshot executes article ownership helpers', () => {
  const article = {
    closest() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    parentElement: null,
  };

  const root = {
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [article];
    },
  };

  const snapshot = runInNewContext(serializeDomSnapshot());

  const actual = snapshot(canonicalPostIdentity, root);

  assert.equal(actual.articles, 1);
  assert.equal(actual.missingIdentity, 1);
  assert.equal(actual.rows.length, 0);
});
