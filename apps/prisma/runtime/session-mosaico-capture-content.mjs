export function classifyTimelineContent(state) {
  if (!state || state.blocked) return "unavailable";

  if (state.articleCount > 0 && state.permalinkCount > 0) {
    return "content";
  }

  if (state.loading) return "loading";

  if (state.explicitEmpty && state.articleCount === 0) {
    return "empty";
  }

  return "pending";
}

export function summarizeCaptureResult(result) {
  const count = (value) =>
    Number.isSafeInteger(value) && value >= 0 ? value : null;

  return {
    scanned: count(result?.scanned),
    unique: count(result?.unique),
    duplicates: count(result?.duplicates),
    matched: Array.isArray(result?.matched) ? result.matched.length : null,
    excluded: Array.isArray(result?.excluded) ? result.excluded.length : null,
    unknown: Array.isArray(result?.unknown) ? result.unknown.length : null,
    snapshots: count(result?.snapshots),
    scrolls: count(result?.scrolls),
    eligible: result?.eligible === true,
    unknownFields: countUnknownFields(result?.unknown),
    semantic: result?.evidence?.semantic ?? null,
  };
}

function countUnknownFields(rows) {
  const counts = {};
  const allowed = new Set([
    "retweet",
    "reply",
    "quote",
    "video",
    "photo",
    "likes",
    "retweets",
    "evidence",
    "evidenceCapacity",
  ]);

  for (const row of rows ?? []) {
    for (const field of new Set(row.fields ?? [])) {
      if (!allowed.has(field)) continue;

      counts[field] = (counts[field] ?? 0) + 1;
    }
  }

  return counts;
}
