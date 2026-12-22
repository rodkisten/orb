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

export function createDomAccumulator({ maxPosts = 200 } = {}) {
  if (!Number.isSafeInteger(maxPosts) || maxPosts < 1 || maxPosts > 1000) {
    throw new Error('INVALID_CAPTURE_LIMIT');
  }

  const posts = new Map();

  let scanned = 0;
  let duplicates = 0;
  let invalid = 0;
  let dropped = 0;

  function ingest(rows) {
    if (!Array.isArray(rows)) {
      throw new Error('INVALID_DOM_SNAPSHOT');
    }

    let added = 0;

    for (const row of rows) {
      scanned++;

      const post = normalizeDomPost(row);

      if (!post) {
        invalid++;
        continue;
      }

      const previous = posts.get(post.id);

      if (previous) {
        duplicates++;

        for (const key of ['retweet', 'reply', 'quote', 'video', 'photo', 'likes', 'retweets']) {
          if (previous[key] === null && post[key] !== null) {
            previous[key] = post[key];
          }
        }

        continue;
      }

      if (posts.size >= maxPosts) {
        dropped++;
        continue;
      }

      posts.set(post.id, post);
      added++;
    }

    return {
      added,
      total: posts.size,
      full: posts.size >= maxPosts,
    };
  }

  function result(filters = {}) {
    const matched = [];
    const excluded = [];
    const unknown = [];

    for (const post of posts.values()) {
      const decision = matchDomFilters(post, filters);

      if (decision.status === 'matched') {
        matched.push({ ...post });
      } else if (decision.status === 'excluded') {
        excluded.push({
          id: post.id,
          reasons: decision.reasons,
        });
      } else {
        unknown.push({
          id: post.id,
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
      unique: posts.size,
      matched,
      excluded,
      unknown,
    };
  }

  return { ingest, result };
}

// Evaluated in the browser with canonicalPostIdentity injected.
// Returns identities and positive media evidence only.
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

    rows.push({
      ...identity,
      video: video ? true : null,
      photo: photo ? true : null,
      retweet: null,
      reply: null,
      quote: null,
      likes: null,
      retweets: null,
    });
  }

  return {
    articles: articles.length,
    ambiguous,
    missingIdentity,
    rows,
  };
}
