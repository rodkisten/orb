export const captureOperations = Object.freeze({
  likes: 'Likes',
  bookmarks: 'Bookmarks',
  list: 'ListLatestTweetsTimeline',
});

export function captureKind(sourceId) {
  if (sourceId === 'likes' || sourceId === 'bookmarks') {
    return sourceId;
  }

  if (typeof sourceId === 'string' && /^list:\d{1,30}$/.test(sourceId)) {
    return 'list';
  }

  return null;
}

export function matchesCaptureOperation(sourceId, operation) {
  const kind = captureKind(sourceId);

  return kind !== null && captureOperations[kind] === operation;
}
