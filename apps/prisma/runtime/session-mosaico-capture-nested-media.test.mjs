import assert from 'node:assert/strict';
import { test } from 'node:test';

import { canonicalPostIdentity, collectDomSnapshot } from './session-mosaico-capture-dom.mjs';

const selectors = {
  article: 'article',
  main: 'main',
  quote: 'quote',
  permalink: 'permalink',
  time: 'time',
  video: 'video',
  photo: 'photo',
  extension: 'extension',
};

class Element {
  constructor(kind, href = null) {
    this.kind = kind;
    this.href = href;
    this.children = [];
    this.parentElement = null;
  }

  append(...nodes) {
    for (const node of nodes) {
      node.parentElement = this;
      this.children.push(node);
    }

    return this;
  }

  matches(selector) {
    if (selector === 'a[href]') {
      return this.kind === 'permalink';
    }

    return this.kind === selector;
  }

  closest(selector) {
    let current = this;

    while (current) {
      if (current.matches(selector)) {
        return current;
      }

      current = current.parentElement;
    }

    return null;
  }

  querySelectorAll(selector) {
    const result = [];

    for (const child of this.children) {
      if (child.matches(selector)) {
        result.push(child);
      }

      result.push(...child.querySelectorAll(selector));
    }

    return result;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

const el = (kind) => new Element(kind);

const link = (id) => new Element('permalink', `https://x.com/i/web/status/${id}`);

function post(id, ...children) {
  const node = el('article');

  if (id !== null) {
    node.append(link(id));
  }

  return node.append(...children);
}

function capture(node) {
  const root = el('document').append(el('main').append(node));

  const previous = Object.getOwnPropertyDescriptor(globalThis, 'location');

  Object.defineProperty(globalThis, 'location', {
    configurable: true,
    value: {
      origin: 'https://x.com',
    },
  });

  try {
    const result = collectDomSnapshot(canonicalPostIdentity, root, selectors);

    assert.equal(result.rows.length, 1);

    return result.rows[0];
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'location', previous);
    } else {
      delete globalThis.location;
    }
  }
}

const cases = [
  {
    name: 'direct video',
    build: () => post('100', el('video')),
    video: true,
  },
  {
    name: 'same identity nested video',
    build: () => post('100', post('100', el('video'))),
    video: true,
  },
  {
    name: 'same identity nested photo',
    build: () => post('100', post('100', el('photo'))),
    photo: true,
  },
  {
    name: 'mixed media',
    build: () => post('100', post('100', el('video'), el('photo'))),
    video: true,
    photo: true,
  },
  {
    name: 'duplicate matching links',
    build: () => post('100', post('100', link('100'), el('video'))),
    video: true,
  },
  {
    name: 'different nested identity',
    build: () => post('100', post('200', el('video'))),
  },
  {
    name: 'unknown nested identity',
    build: () => post('100', post(null, el('video'))),
  },
  {
    name: 'ambiguous nested identity',
    build: () => post('100', post('100', link('200'), el('video'))),
  },
  {
    name: 'quote boundary',
    build: () => post('100', el('quote').append(post('100', el('video')))),
  },
  {
    name: 'extension boundary',
    build: () => post('100', el('extension').append(post('100', el('video')))),
  },
  {
    name: 'multiple matching wrappers',
    build: () => post('100', post('100', post('100', el('video')))),
    video: true,
  },
  {
    name: 'conflicting intermediate wrapper',
    build: () => post('100', post('200', post('100', el('video')))),
  },
  {
    name: 'unknown intermediate wrapper',
    build: () => post('100', post(null, post('100', el('video')))),
  },
  {
    name: 'missing media remains unknown',
    build: () => post('100'),
  },
];

for (const entry of cases) {
  test(entry.name, () => {
    const row = capture(entry.build());

    assert.equal(row.id, '100');
    assert.equal(row.video, entry.video ?? null);
    assert.equal(row.photo, entry.photo ?? null);

    assert.equal(row.retweet, null);
    assert.equal(row.reply, null);
  });
}
