export function sanitizeCaptureFilters(settingsJson) {
  let settings;
  try {
    settings = JSON.parse(settingsJson);
  } catch {
    throw new Error('INVALID_SETTINGS');
  }
  const filters = settings?.filters;
  if (
    !settings ||
    typeof settings !== 'object' ||
    typeof settings.destinationId !== 'string' ||
    settings.destinationId === 'default' ||
    !/^[A-Za-z0-9_:@./-]{1,160}$/.test(settings.destinationId) ||
    !filters ||
    typeof filters !== 'object' ||
    !['all', 'video', 'photo', 'mixed'].includes(filters.media) ||
    ['retweets', 'replies', 'quotes'].some((key) => typeof filters[key] !== 'boolean') ||
    ['minLikes', 'minRetweets'].some(
      (key) => !Number.isSafeInteger(filters[key]) || filters[key] < 0 || filters[key] > 1000000,
    )
  )
    throw new Error('INVALID_SETTINGS');

  return {
    retweets: filters.retweets,
    replies: filters.replies,
    quotes: filters.quotes,
    media: filters.media,
    minLikes: filters.minLikes,
    minRetweets: filters.minRetweets,
  };
}
