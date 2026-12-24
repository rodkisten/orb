import test from 'node:test';
import assert from 'node:assert/strict';

import { canonicalPostIdentity, collectDomSnapshot } from './session-mosaico-capture-dom.mjs';

import { captureSelectors as selectors } from './session-mosaico-capture-selectors.mjs';

import { createDomCaptureExecutor } from './session-mosaico-capture-executor.mjs';

function fixture({
  quotedVideo = false,
  ownVideo = false,
  quotedPermalink = false,
  extensionVideo = false,
} = {}) {
  const article = {
    closest: () => null,
    parentElement: {
      closest: () => null,
    },
    querySelectorAll(selector) {
      if (selector === selectors.time) {
        return quotedPermalink ? [time, quotedTime] : [time];
      }

      if (selector === selectors.video) {
        return [
          ...(ownVideo ? [node()] : []),
          ...(quotedVideo ? [node({ quote: true })] : []),
          ...(extensionVideo ? [node({ extension: true })] : []),
        ];
      }

      return [];
    },
  };

  function node({ quote = false, extension = false, href, anchor } = {}) {
    return {
      href,
      closest(selector) {
        if (selector === selectors.quote) {
          return quote ? {} : null;
        }

        if (selector === selectors.extension) {
          return extension ? {} : null;
        }

        if (selector === selectors.article) {
          return article;
        }

        if (selector === 'a[href]') {
          return anchor ?? null;
        }

        return null;
      },
    };
  }

  const anchor = node({
    href: 'https://x.com/example/status/123',
  });

  const quotedAnchor = node({
    quote: true,
    href: 'https://x.com/example/status/456',
  });

  const time = node({ anchor });

  const quotedTime = node({
    quote: true,
    anchor: quotedAnchor,
  });

  return {
    querySelector: () => null,
    querySelectorAll: () => [article],
  };
}

function capture(options) {
  const previous = globalThis.location;

  globalThis.location = {
    origin: 'https://x.com',
  };

  try {
    return collectDomSnapshot(canonicalPostIdentity, fixture(options), selectors);
  } finally {
    if (previous === undefined) {
      delete globalThis.location;
    } else {
      globalThis.location = previous;
    }
  }
}

test('quoted video does not classify primary post as video', () => {
  const result = capture({ quotedVideo: true });

  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].video, null);
});

test('primary video remains positive evidence', () => {
  const result = capture({
    ownVideo: true,
    quotedVideo: true,
  });

  assert.equal(result.rows[0].video, true);
});

test('quoted permalink does not make primary identity ambiguous', () => {
  const result = capture({ quotedPermalink: true });

  assert.equal(result.ambiguous, 0);
  assert.equal(result.rows[0].id, '123');
});

test('extension media is excluded', () => {
  const result = capture({ extensionVideo: true });

  assert.equal(result.rows[0].video, null);
});

test('final identity change invalidates delivery eligibility', async () => {
  let inspections = 0;

  const executor = createDomCaptureExecutor({
    adapter: {
      async inspect() {
        inspections++;

        return {
          identityVerified: inspections < 3,
          routeVerified: true,
        };
      },
      async snapshot() {
        return {
          rows: [{ id: '123', video: true }],
        };
      },
      async scroll() {
        return { moved: true };
      },
    },
  });

  const result = await executor.run({
    budget: { maxScrolls: 0 },
  });

  assert.equal(result.eligible, false);
  assert.equal(result.reason, 'ACCOUNT_UNCONFIRMED');
  assert.equal(result.matched.length, 0);
});

test('deadline expiration during progress invalidates delivery', async () => {
  let time = 0;

  const executor = createDomCaptureExecutor({
    now: () => time,
    adapter: {
      async inspect() {
        return {
          identityVerified: true,
          routeVerified: true,
        };
      },
      async snapshot() {
        return {
          rows: [{ id: '123' }],
        };
      },
      async scroll() {
        return { moved: true };
      },
    },
  });

  const result = await executor.run({
    budget: {
      maxScrolls: 0,
      maxDurationMs: 1000,
    },
    onProgress() {
      time = 1001;
    },
  });

  assert.equal(result.reason, 'TIME_LIMIT');
  assert.equal(result.eligible, false);
  assert.equal(result.matched.length, 0);
});
