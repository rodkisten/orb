const numericId = /^[0-9]{1,30}$/;

function validId(value) {
  return typeof value === 'string' && numericId.test(value);
}

export function createAuthorIdentityCache({ maxPosts = 1000 } = {}) {
  if (!Number.isSafeInteger(maxPosts) || maxPosts < 1 || maxPosts > 5000) {
    throw new Error('INVALID_AUTHOR_CACHE_LIMIT');
  }

  const authors = new Map();
  let saturated = false;

  function hasSaturated() {
    return saturated;
  }

  function observe(tweetId, authorId) {
    if (!validId(tweetId) || !validId(authorId)) {
      return false;
    }

    if (!authors.has(tweetId) && authors.size >= maxPosts) {
      saturated = true;
      return false;
    }

    if (!authors.has(tweetId)) {
      authors.set(tweetId, authorId);
    } else if (authors.get(tweetId) !== authorId) {
      authors.set(tweetId, null);
    }

    return true;
  }

  function enrich(row) {
    if (!validId(row?.id)) return row;

    const known = authors.get(row.id);

    if (
      authors.has(row.id) &&
      (known === null || (validId(row.authorId) && row.authorId !== known))
    ) {
      const { authorId: _authorId, ...rest } = row;
      return { ...rest, authorConflict: true };
    }

    return validId(known) ? { ...row, authorId: known } : row;
  }

  function invalidate(tweetId) {
    if (!validId(tweetId)) return false;

    if (!authors.has(tweetId) && authors.size >= maxPosts) {
      saturated = true;
      return false;
    }

    authors.set(tweetId, null);
    return true;
  }

  function reconcile(rows) {
    return rows.map((row) => {
      const enriched = row.authorConflict === true ? row : enrich(row);

      if (enriched.authorConflict !== true) {
        return enriched;
      }

      const { authorId: _authorId, authorConflict: _authorConflict, ...rest } = enriched;

      return rest;
    });
  }

  function clear() {
    authors.clear();
    saturated = false;
  }

  return {
    observe,
    enrich,
    invalidate,
    reconcile,
    hasSaturated,
    clear,
  };
}
