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

  if (path === '/i/bookmarks') {
    return { kind: 'bookmarks', confirmed: true };
  }

  if (path === '/i/history') {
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
    ...(typeof value.authorId === 'string' && /^\d{1,30}$/.test(value.authorId)
      ? { authorId: value.authorId }
      : {}),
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

function nextObservationTime(now, lastObservedAt) {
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

  return observedAt;
}

function resolveDomEvidence({
  filters,
  evidence,
  identities,
  saturated,
  authorConflicts,
  scanned,
  duplicates,
  invalid,
  dropped,
  observationDrops,
}) {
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

    if (authorConflicts.has(id) || resolved.conflicts.includes('authorId')) {
      delete post.authorId;
      post.authorConflict = true;
    }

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
  const authorConflicts = new Set();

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

    const observedAt = nextObservationTime(now, lastObservedAt);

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

      const { id, url: _url, ...metadata } = post;

      if (row.authorConflict === true) {
        authorConflicts.add(id);
      }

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

  function enrich(observations) {
    if (!Array.isArray(observations) || observations.length > 2000) {
      throw new Error('INVALID_SEMANTIC_EVIDENCE');
    }

    let applied = 0;
    let ignored = 0;

    for (const row of observations) {
      if (!identities.has(row.id)) {
        ignored++;
        continue;
      }

      const result = evidence.ingest({
        id: row.id,
        source: 'authorized-metadata',
        observedAt: row.observedAt,
        metadata: row.metadata,
      });

      if (!result.accepted) {
        saturated.add(row.id);
        observationDrops++;
        continue;
      }

      applied++;
    }

    return { applied, ignored };
  }

  function result(filters = {}) {
    return resolveDomEvidence({
      filters,
      evidence,
      identities,
      saturated,
      authorConflicts,
      scanned,
      duplicates,
      invalid,
      dropped,
      observationDrops,
    });
  }

  return { ingest, enrich, result };
}

export {
  collectDomSnapshot,
  serializeDomSnapshot,
} from './session-mosaico-capture-dom-snapshot.mjs';
