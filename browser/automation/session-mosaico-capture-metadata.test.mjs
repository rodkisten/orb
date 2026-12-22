import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

import { collectPostMetadata } from './session-mosaico-capture-metadata.mjs';

const quoteSelector = 'quote';

function node({ text = '', attributes = {}, owned = true, parentElement = null } = {}) {
  return {
    textContent: text,
    owned,
    parentElement,
    getAttribute(name) {
      return attributes[name] ?? null;
    },
  };
}

function collect({ likes = [], retweets = [], social = [], replies = [], quotes = [] } = {}) {
  const article = {
    querySelectorAll(selector) {
      if (selector === quoteSelector) {
        return quotes;
      }

      if (selector.includes('socialContext')) {
        return social;
      }

      if (selector.includes('replyContext')) {
        return replies;
      }

      if (selector.includes('data-testid="like"')) {
        return likes;
      }

      if (selector.includes('data-testid="retweet"')) {
        return retweets;
      }

      return [];
    },
  };

  return collectPostMetadata(article, (item) => item?.owned === true, quoteSelector);
}

test('missing evidence remains unknown', () => {
  assert.deepEqual(collect(), {
    retweet: null,
    reply: null,
    quote: null,
    likes: null,
    retweets: null,
  });
});

test('exact visible likes count', () => {
  assert.equal(
    collect({
      likes: [node({ text: '125' })],
    }).likes,
    125,
  );
});

test('explicit zero is a known count', () => {
  assert.equal(
    collect({
      likes: [node({ text: '0' })],
    }).likes,
    0,
  );
});

test('English accessibility count', () => {
  assert.equal(
    collect({
      likes: [
        node({
          attributes: {
            'aria-label': '1,234 Likes. Like',
          },
        }),
      ],
    }).likes,
    1234,
  );
});

test('Portuguese accessibility count', () => {
  assert.equal(
    collect({
      likes: [
        node({
          attributes: {
            'aria-label': '1.234 Curtidas. Curtir',
          },
        }),
      ],
    }).likes,
    1234,
  );
});

test('abbreviated counts remain unknown', () => {
  for (const text of ['1K', '1.2K', '2 mil', '3M']) {
    assert.equal(
      collect({
        likes: [node({ text })],
      }).likes,
      null,
    );
  }
});

test('conflicting exact counts remain unknown', () => {
  assert.equal(
    collect({
      likes: [
        node({
          text: '100',
          attributes: {
            'aria-label': '101 Likes. Like',
          },
        }),
      ],
    }).likes,
    null,
  );
});

test('duplicate identical counts are accepted', () => {
  assert.equal(
    collect({
      likes: [node({ text: '100' }), node({ text: '100' })],
    }).likes,
    100,
  );
});

test('foreign engagement is excluded', () => {
  assert.equal(
    collect({
      likes: [
        node({
          text: '999',
          owned: false,
        }),
      ],
    }).likes,
    null,
  );
});

test('exact repost count', () => {
  assert.equal(
    collect({
      retweets: [node({ text: '25' })],
    }).retweets,
    25,
  );
});

test('interaction state does not classify repost', () => {
  assert.equal(
    collect({
      retweets: [
        node({
          attributes: {
            'aria-pressed': 'false',
          },
        }),
      ],
    }).retweet,
    null,
  );
});

test('positive English repost context', () => {
  assert.equal(
    collect({
      social: [node({ text: 'Someone reposted' })],
    }).retweet,
    true,
  );
});

test('positive Portuguese repost context', () => {
  assert.equal(
    collect({
      social: [node({ text: 'Alguém republicou' })],
    }).retweet,
    true,
  );
});

test('unrelated social context remains unknown', () => {
  assert.equal(
    collect({
      social: [node({ text: 'Pinned' })],
    }).retweet,
    null,
  );
});

test('foreign social context is excluded', () => {
  assert.equal(
    collect({
      social: [
        node({
          text: 'Someone reposted',
          owned: false,
        }),
      ],
    }).retweet,
    null,
  );
});

test('positive reply context', () => {
  assert.equal(
    collect({
      replies: [node({ text: 'Respondendo a @someone' })],
    }).reply,
    true,
  );
});

test('foreign reply context is excluded', () => {
  assert.equal(
    collect({
      replies: [
        node({
          text: 'Replying to @someone',
          owned: false,
        }),
      ],
    }).reply,
    null,
  );
});

test('owned quote boundary is recognized', () => {
  assert.equal(
    collect({
      quotes: [
        node({
          parentElement: node(),
        }),
      ],
    }).quote,
    true,
  );
});

test('foreign quote boundary is excluded', () => {
  assert.equal(
    collect({
      quotes: [
        node({
          parentElement: node({
            owned: false,
          }),
        }),
      ],
    }).quote,
    null,
  );
});

test('embedded helper matches standalone implementation', () => {
  const dom = readFileSync(new URL('./session-mosaico-capture-dom.mjs', import.meta.url), 'utf8');

  const helper = collectPostMetadata.toString();

  const normalize = (value) => value.replace(/\s+/g, '');

  assert.ok(normalize(dom).includes(normalize(helper)));
});
