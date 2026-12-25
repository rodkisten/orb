import { semanticObservation } from './session-mosaico-capture-semantic.mjs';
function validId(value) {
  return typeof value === 'string' && /^\d{1,30}$/.test(value);
}

function selectListTimeline(data) {
  const list = data?.list;

  return (
    list?.tweets_timeline?.timeline ??
    list?.tweets_timeline_v2?.timeline ??
    list?.tweets_timeline ??
    list?.timeline
  );
}

function selectTimeline(data, kind) {
  switch (kind) {
    case 'likes':
      return data?.user_result_by_rest_id?.result?.favorites_by_time_timeline_v2?.timeline;
    case 'bookmarks':
      return data?.bookmark_timeline_v2?.timeline;
    case 'list':
      return selectListTimeline(data);
    default:
      return null;
  }
}

function collectEntries(timeline) {
  if (!Array.isArray(timeline?.instructions)) {
    throw new Error('INVALID_RESPONSE');
  }

  const entries = [];

  for (const instruction of timeline.instructions) {
    if (Array.isArray(instruction?.entries)) {
      entries.push(...instruction.entries);
    } else if (instruction?.entry) {
      entries.push(instruction.entry);
    }
  }

  return {
    entries: entries.slice(0, 500),
    truncated: entries.length > 500,
  };
}

function readCursor(content, previous) {
  const type = content?.cursorType ?? content?.cursor_type;
  const value = content?.value;

  return type === 'Bottom' && typeof value === 'string' && value.length <= 4096 ? value : previous;
}

function collectItems(content) {
  const nested = Array.isArray(content?.items)
    ? content.items.slice(0, 50).map((item) => item?.item?.itemContent)
    : [];

  return [content?.itemContent, content?.item?.itemContent, ...nested];
}

function normalizeTweet(item) {
  const candidate = item?.tweet_results?.result;

  const tweet =
    candidate?.__typename === 'TweetWithVisibilityResults' ? candidate.tweet : candidate;

  if (!validId(tweet?.rest_id) || !tweet?.legacy || typeof tweet.legacy !== 'object') {
    return null;
  }

  return tweet;
}

function matchesSocialFilters(tweet, filters) {
  const legacy = tweet.legacy;

  if (
    filters.retweets === false &&
    (legacy.retweeted_status_result ||
      legacy.retweeted_status_id_str ||
      tweet.retweeted_status_result)
  ) {
    return false;
  }

  if (filters.replies === false && legacy.in_reply_to_status_id_str != null) {
    return false;
  }

  return !(
    filters.quotes === false &&
    (legacy.is_quote_status || legacy.quoted_status_id_str || tweet.quoted_status_result)
  );
}

function matchesMetrics(legacy, filters) {
  return !(
    (filters.minLikes ?? 0) > (legacy.favorite_count ?? 0) ||
    (filters.minRetweets ?? 0) > (legacy.retweet_count ?? 0)
  );
}

function selectMedia(legacy) {
  if (Array.isArray(legacy.extended_entities?.media)) {
    return legacy.extended_entities.media;
  }

  if (Array.isArray(legacy.entities?.media)) {
    return legacy.entities.media;
  }

  return [];
}

function matchesMedia(legacy, filter) {
  const media = selectMedia(legacy);
  const video = media.some((part) => part?.type === 'video');
  const photo = media.some((part) => part?.type === 'photo');

  switch (filter) {
    case 'video':
      return video;
    case 'photo':
      return photo;
    case 'mixed':
      return video && photo;
    default:
      return true;
  }
}

function matchesFilters(tweet, filters) {
  return (
    matchesSocialFilters(tweet, filters) &&
    matchesMetrics(tweet.legacy, filters) &&
    matchesMedia(tweet.legacy, filters.media)
  );
}

function observeAuthor(authors, tweet) {
  const identity = tweet.rest_id;

  const candidates = [tweet.legacy.user_id_str, tweet.core?.user_results?.result?.rest_id].filter(
    validId,
  );

  const known = authors.get(identity) ?? new Set();

  for (const authorId of candidates) {
    known.add(authorId);
  }

  authors.set(identity, known);
}

function resolveAuthors(ids, authors) {
  return [...ids].map((tweetId) => {
    const known = authors.get(tweetId);

    return known?.size === 1 ? { tweetId, authorId: known.values().next().value } : { tweetId };
  });
}

function consumeEntry(entry, state, filters) {
  const content = entry?.content;

  if (Array.isArray(content?.items) && content.items.length > 50) {
    state.authorEvidenceIncomplete = true;
  }

  state.cursor = readCursor(content, state.cursor);

  for (const item of collectItems(content)) {
    const tweet = normalizeTweet(item);

    if (!tweet) continue;

    state.scanned++;

    if (!matchesFilters(tweet, filters)) continue;

    state.ids.add(tweet.rest_id);
    observeAuthor(state.authors, tweet);

    if (state.ids.size === 200) {
      state.authorEvidenceIncomplete = true;
      break;
    }
  }
}

export function parseCaptureTimeline(data, kind, filters = {}) {
  const { entries, truncated } = collectEntries(selectTimeline(data, kind));

  const state = {
    ids: new Set(),
    authors: new Map(),
    cursor: null,
    scanned: 0,
    authorEvidenceIncomplete: truncated,
  };

  for (const entry of entries) {
    consumeEntry(entry, state, filters);

    if (state.ids.size === 200) {
      state.authorEvidenceIncomplete = true;
      break;
    }
  }

  const tweets = state.authorEvidenceIncomplete
    ? [...state.ids].map((tweetId) => ({ tweetId }))
    : resolveAuthors(state.ids, state.authors);

  const authorConflicts = [...state.ids].filter((id) => state.authors.get(id)?.size > 1);

  return {
    tweetIds: [...state.ids],
    ...(state.authorEvidenceIncomplete ? { authorEvidenceIncomplete: true } : {}),
    ...(authorConflicts.length ? { authorConflicts } : {}),
    ...(tweets.some((tweet) => tweet.authorId) ? { tweets } : {}),
    cursor: state.cursor,
    scanned: state.scanned,
  };
}

export function serializeCaptureParser() {
  const dependencies = [
    validId,
    selectListTimeline,
    selectTimeline,
    collectEntries,
    readCursor,
    collectItems,
    normalizeTweet,
    matchesSocialFilters,
    matchesMetrics,
    selectMedia,
    matchesMedia,
    matchesFilters,
    observeAuthor,
    resolveAuthors,
    consumeEntry,
  ];

  const declarations = dependencies.map((dependency) => dependency.toString()).join('\n');

  return `(() => {
    ${declarations}
    return (${parseCaptureTimeline.toString()});
  })()`;
}

export function parseCaptureSemanticEvidence(data, kind) {
  const { entries, truncated } = collectEntries(selectTimeline(data, kind));

  if (truncated) return null;

  const observations = [];

  for (const entry of entries) {
    const content = entry?.content;

    if (Array.isArray(content?.items) && content.items.length > 50) {
      return null;
    }

    for (const item of collectItems(content)) {
      const tweet = normalizeTweet(item);

      if (!tweet) continue;

      const observation = semanticObservation(tweet);

      if (!observation) continue;

      if (observations.length >= 500) {
        return null;
      }

      observations.push(observation);
    }
  }

  return observations;
}
