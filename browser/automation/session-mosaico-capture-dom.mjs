import { createEvidenceMerger } from './session-mosaico-capture-evidence.mjs';

// Serializable, read-only DOM capture primitives.
// No credential access, private request replay or DOM mutations.

export function classifyCaptureRoute(pathname, selectedTab = '') {
  const path = String(pathname ?? '')
    .replace(/\/+$/, '')
    .toLowerCase();

  const tab = String(selectedTab).trim().toLowerCase();

  if (/^\/i\/(?:likes|history\/likes|bookmarks\/likes)$/.test(path)) {
    return { kind: 'likes', confirmed: true };
  }

  if (/^\/[a-z0-9_]{1,15}\/likes$/.test(path)) {
    return { kind: 'profile-likes', confirmed: false };
  }

  if (/^\/i\/(?:history|bookmarks)$/.test(path)) {
    if (/^(likes|curtidas|liked posts|me gusta)$/.test(tab)) {
      return { kind: 'likes', confirmed: true };
    }

    if (/^(bookmarks|salvos|itens salvos|favoritos)$/.test(tab)) {
      return { kind: 'bookmarks', confirmed: true };
    }

    return { kind: 'history', confirmed: false };
  }

  const list = path.match(/^\/i\/lists\/(\d{1,30})$/);

  if (list) {
    return {
      kind: 'list',
      listId: list[1],
      confirmed: true,
    };
  }

  if (/^\/[a-z0-9_]{1,15}\/lists$/.test(path)) {
    return { kind: 'profile-lists', confirmed: true };
  }

  if (path === '/i/lists') {
    return { kind: 'list-index', confirmed: true };
  }

  return { kind: 'unknown', confirmed: false };
}

export function canonicalPostIdentity(href, origin = 'https://x.com') {
  try {
    const url = new URL(href, origin);

    if (
      url.protocol !== 'https:' ||
      !['x.com', 'twitter.com'].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    const match = url.pathname.match(
      /^\/(?:[A-Za-z0-9_]{1,15}\/status|i\/web\/status)\/(\d{1,30})\/?$/,
    );

    if (!match) return null;

    return {
      id: match[1],
      url: `https://x.com/i/web/status/${match[1]}`,
    };
  } catch {
    return null;
  }
}

export function normalizeDomPost(value) {
  if (!value || typeof value.id !== 'string' || !/^\d{1,30}$/.test(value.id)) {
    return null;
  }

  const triState = (input) => (typeof input === 'boolean' ? input : null);

  const count = (input) => (Number.isSafeInteger(input) && input >= 0 ? input : null);

  return {
    id: value.id,
    url: `https://x.com/i/web/status/${value.id}`,
    retweet: triState(value.retweet),
    reply: triState(value.reply),
    quote: triState(value.quote),
    video: triState(value.video),
    photo: triState(value.photo),
    likes: count(value.likes),
    retweets: count(value.retweets),
  };
}

export function matchDomFilters(post, filters = {}) {
  const reasons = [];
  const unknown = [];

  function exclude(flag, field) {
    if (flag !== false) return;

    if (post[field] === true) {
      reasons.push(field);
    } else if (post[field] !== false) {
      unknown.push(field);
    }
  }

  exclude(filters.retweets, 'retweet');
  exclude(filters.replies, 'reply');
  exclude(filters.quotes, 'quote');

  function requireMedia(field) {
    if (post[field] === false) {
      reasons.push(field);
    } else if (post[field] !== true) {
      unknown.push(field);
    }
  }

  if (filters.media === 'video') {
    requireMedia('video');
  }

  if (filters.media === 'photo') {
    requireMedia('photo');
  }

  if (filters.media === 'mixed') {
    requireMedia('video');
    requireMedia('photo');
  }

  function minimum(value, field) {
    if (!(value > 0)) return;

    if (post[field] === null || post[field] === undefined) {
      unknown.push(field);
    } else if (post[field] < value) {
      reasons.push(field);
    }
  }

  minimum(filters.minLikes, 'likes');
  minimum(filters.minRetweets, 'retweets');

  return {
    status: reasons.length ? 'excluded' : unknown.length ? 'unknown' : 'matched',
    reasons,
    unknown,
  };
}

export function createDomAccumulator({
  maxPosts = 200,
  maxObservations = 128,
  now = Date.now,
} = {}) {
  if (!Number.isSafeInteger(maxPosts) || maxPosts < 1 || maxPosts > 1000) {
    throw new Error('INVALID_CAPTURE_LIMIT');
  }

  if (typeof now !== 'function') {
    throw new Error('INVALID_CAPTURE_CLOCK');
  }

  const evidence = createEvidenceMerger({
    maxPosts,
    maxObservations,
  });

  const identities = new Set();
  const saturated = new Set();

  let scanned = 0;
  let duplicates = 0;
  let invalid = 0;
  let dropped = 0;
  let observationDrops = 0;
  let lastObservedAt = -1;

  function ingest(rows) {
    if (!Array.isArray(rows)) {
      throw new Error('INVALID_DOM_SNAPSHOT');
    }

    const timestamp = now();

    if (!Number.isSafeInteger(timestamp) || timestamp < 0) {
      throw new Error('INVALID_CAPTURE_CLOCK');
    }

    // Preserve snapshot ordering even when the wall clock
    // has millisecond collisions or moves backwards.
    const observedAt = Math.max(timestamp, lastObservedAt + 1);

    if (!Number.isSafeInteger(observedAt)) {
      throw new Error('INVALID_CAPTURE_CLOCK');
    }

    lastObservedAt = observedAt;

    let added = 0;

    for (const row of rows) {
      scanned++;

      const post = normalizeDomPost(row);

      if (!post) {
        invalid++;
        continue;
      }

      const exists = identities.has(post.id);

      if (exists) {
        duplicates++;
      } else if (identities.size >= maxPosts) {
        dropped++;
        continue;
      }

      const { id, url, ...metadata } = post;

      const result = evidence.ingest({
        id,
        source: 'dom',
        observedAt,
        metadata,
      });

      if (!result.accepted) {
        observationDrops++;
        saturated.add(id);
        continue;
      }

      if (!exists) {
        identities.add(id);
        added++;
      }
    }

    return {
      added,
      total: identities.size,
      full: identities.size >= maxPosts,
    };
  }

  function result(filters = {}) {
    const matched = [];
    const excluded = [];
    const unknown = [];

    let conflictingPosts = 0;

    for (const id of identities) {
      const resolved = evidence.resolve(id);

      if (!resolved) {
        unknown.push({
          id,
          fields: ['evidence'],
        });

        continue;
      }

      if (resolved.conflicts.length) {
        conflictingPosts++;
      }

      // Never deliver using potentially stale evidence
      // after observation capacity has been exhausted.
      if (saturated.has(id)) {
        unknown.push({
          id,
          fields: ['evidenceCapacity'],
        });

        continue;
      }

      const post = normalizeDomPost({
        id,
        ...resolved.metadata,
      });

      const decision = matchDomFilters(post, filters);

      if (decision.status === 'matched') {
        matched.push(post);
      } else if (decision.status === 'excluded') {
        excluded.push({
          id,
          reasons: decision.reasons,
        });
      } else {
        unknown.push({
          id,
          fields: decision.unknown,
        });
      }
    }

    return {
      strategy: 'dom',
      scanned,
      duplicates,
      invalid,
      dropped,
      unique: identities.size,
      matched,
      excluded,
      unknown,
      evidence: {
        conflictingPosts,
        observationDrops,
        saturatedPosts: saturated.size,
      },
    };
  }

  return { ingest, result };
}

// Evaluated in the browser with canonicalPostIdentity injected.
// Returns identities and conservative semantic evidence.
export function collectDomSnapshot(identify, root = document, vocabulary) {
  const selectors = vocabulary ?? {
    article: 'article, [role="article"], [data-testid="tweet"]',
    main: '[data-testid="primaryColumn"], main, [role="main"]',
    quote: '[data-slot="embedded-tweet-frame"], [data-testid="quoteTweet"]',
    permalink: 'a[href*="/status/"]',
    time: 'time',
    video: 'video, [data-testid="videoPlayer"]',
    photo: '[data-testid="tweetPhoto"], img[src*="pbs.twimg.com/media/"]',
    extension: '#x3-root',
  };

  function collectPostMetadata(article, owns, quoteSelector) {
    const parseCount = (value) => {
      if (typeof value !== 'string') return null;

      const text = value.trim();

      if (!/^(?:\d+|\d{1,3}(?:[., ]\d{3})+)$/.test(text)) {
        return null;
      }

      const count = Number(text.replace(/[., ]/g, ''));

      return Number.isSafeInteger(count) && count >= 0 ? count : null;
    };

    const select = (selector) => [...article.querySelectorAll(selector)].filter(owns);

    const attr = (node, name) => node.getAttribute?.(name) ?? null;

    const metric = (selector, labelPattern) => {
      const values = new Set();

      for (const node of select(selector)) {
        const explicit = parseCount(attr(node, 'data-count'));

        if (explicit !== null) {
          values.add(explicit);
        }

        const label = attr(node, 'aria-label') ?? '';

        const match = label.match(labelPattern);

        if (match) {
          const count = parseCount(match[1]);

          if (count !== null) {
            values.add(count);
          }
        }

        const visible = parseCount(node.textContent);

        if (visible !== null) {
          values.add(visible);
        }
      }

      return values.size === 1 ? values.values().next().value : null;
    };

    const likes = metric(
      [
        '[data-testid="like"]',
        '[data-testid="unlike"]',
        '[data-engagement-action="like"] button',
      ].join(', '),
      /^([\d., ]+)\s+(?:likes?|curtidas?|me gusta)(?:[.,]|$)/i,
    );

    const retweets = metric(
      [
        '[data-testid="retweet"]',
        '[data-testid="unretweet"]',
        '[data-engagement-action="retweet"] button',
      ].join(', '),
      /^([\d., ]+)\s+(?:reposts?|retweets?|republicações)(?:[.,]|$)/i,
    );

    const repostPattern = /\b(?:reposted|retweeted|republicou|retuitou|repostou)\b/i;

    const socialContexts = select('[data-testid="socialContext"]');

    const retweet = socialContexts.some((node) => repostPattern.test(node.textContent ?? ''))
      ? true
      : null;

    const replyPattern = /^(?:replying to|respondendo a|en respuesta a)\b/i;

    const replyContexts = select('[data-testid="replyContext"]');

    const reply = replyContexts.some((node) => replyPattern.test((node.textContent ?? '').trim()))
      ? true
      : null;

    // The quote frame itself is intentionally outside
    // normal ownership. Verify its containing element.
    const quote = [...article.querySelectorAll(quoteSelector)].some(
      (node) => node.parentElement && owns(node.parentElement),
    )
      ? true
      : null;

    return {
      retweet,
      reply,
      quote,
      likes,
      retweets,
    };
  }

  const scope =
    root.querySelector('[data-testid="primaryColumn"]') ??
    root.querySelector(selectors.main) ??
    root;

  const articles = scope.querySelectorAll(selectors.article);

  const rows = [];

  let ambiguous = 0;
  let missingIdentity = 0;

  for (const article of [...articles].slice(0, 200)) {
    if (article.closest(selectors.extension)) continue;
    if (article.closest(selectors.quote)) continue;

    if (article.parentElement?.closest(selectors.article)) {
      continue;
    }

    const own = (node) =>
      Boolean(
        node &&
        !node.closest(selectors.extension) &&
        !node.closest(selectors.quote) &&
        node.closest(selectors.article) === article,
      );

    const candidates = new Map();

    for (const time of article.querySelectorAll(selectors.time)) {
      if (!own(time)) continue;

      const anchor = time.closest('a[href]');

      if (!own(anchor)) continue;

      const identity = identify(anchor.href, location.origin);

      if (identity) {
        candidates.set(identity.id, identity);
      }
    }

    if (!candidates.size) {
      for (const anchor of article.querySelectorAll(selectors.permalink)) {
        if (!own(anchor)) continue;

        const identity = identify(anchor.href, location.origin);

        if (identity) {
          candidates.set(identity.id, identity);
        }
      }
    }

    if (candidates.size !== 1) {
      if (candidates.size > 1) ambiguous++;
      else missingIdentity++;

      continue;
    }

    const identity = candidates.values().next().value;

    // Nested article wrappers can represent the same post.
    // Require explicit identity at every nested boundary.
    const identityCache = new Map();

    const localIdentities = (owner) => {
      if (identityCache.has(owner)) {
        return identityCache.get(owner);
      }

      const ids = new Set();

      for (const anchor of owner.querySelectorAll(selectors.permalink)) {
        if (anchor.closest(selectors.extension)) continue;
        if (anchor.closest(selectors.quote)) continue;

        if (anchor.closest(selectors.article) !== owner) {
          continue;
        }

        const candidate = identify(anchor.href, location.origin);

        if (candidate) {
          ids.add(candidate.id);
        }
      }

      identityCache.set(owner, ids);

      return ids;
    };

    const ownsMedia = (node) => {
      if (own(node)) return true;

      if (!node || node.closest(selectors.extension) || node.closest(selectors.quote)) {
        return false;
      }

      let owner = node.closest(selectors.article);

      if (!owner || owner === article) {
        return false;
      }

      while (owner && owner !== article) {
        const ids = localIdentities(owner);

        if (ids.size !== 1 || !ids.has(identity.id)) {
          return false;
        }

        owner = owner.parentElement?.closest(selectors.article);
      }

      return owner === article;
    };

    const video = [...article.querySelectorAll(selectors.video)].some(ownsMedia);

    const photo = [...article.querySelectorAll(selectors.photo)].some(ownsMedia);

    const metadata = collectPostMetadata(article, ownsMedia, selectors.quote);

    rows.push({
      ...identity,
      video: video ? true : null,
      photo: photo ? true : null,
      ...metadata,
    });
  }

  return {
    articles: articles.length,
    ambiguous,
    missingIdentity,
    rows,
  };
}
