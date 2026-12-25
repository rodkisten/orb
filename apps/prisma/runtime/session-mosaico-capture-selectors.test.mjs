import test from 'node:test';
import assert from 'node:assert/strict';

import { captureSelectors, belongsToPost } from './session-mosaico-capture-selectors.mjs';

function fixture({ quote = false, extension = false, nested = false } = {}) {
  const post = {};
  const child = {};

  const node = {
    closest(selector) {
      if (selector === captureSelectors.quote) {
        return quote ? {} : null;
      }

      if (selector === captureSelectors.extension) {
        return extension ? {} : null;
      }

      if (selector === captureSelectors.article) {
        return nested ? child : post;
      }

      return null;
    },
  };

  return { node, post };
}

test('accepts media owned by the primary post', () => {
  const { node, post } = fixture();

  assert.equal(belongsToPost(node, post, captureSelectors), true);
});

test('rejects media inside modern quote frames', () => {
  const { node, post } = fixture({ quote: true });

  assert.equal(belongsToPost(node, post, captureSelectors), false);
});

test('rejects extension-owned content', () => {
  const { node, post } = fixture({ extension: true });

  assert.equal(belongsToPost(node, post, captureSelectors), false);
});

test('rejects media belonging to nested posts', () => {
  const { node, post } = fixture({ nested: true });

  assert.equal(belongsToPost(node, post, captureSelectors), false);
});

test('rejects missing ownership evidence', () => {
  assert.equal(belongsToPost(null, {}, captureSelectors), false);
});

test('supports modern and legacy article markers', () => {
  assert.match(captureSelectors.article, /role="article"/);
  assert.match(captureSelectors.article, /data-testid="tweet"/);
});

test('selector vocabulary is immutable', () => {
  assert.equal(Object.isFrozen(captureSelectors), true);
});
