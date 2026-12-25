export function classifyTimelineContent(state) {
  if (!state || state.blocked) return 'unavailable';
  if (state.articleCount > 0 && state.permalinkCount > 0) {
    return 'content';
  }
  if (state.loading) return 'loading';
  if (state.explicitEmpty && state.articleCount === 0) {
    return 'empty';
  }
  return 'pending';
}

export function summarizeCaptureResult(result) {
  const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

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
  };
}
