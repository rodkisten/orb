// Pure and safe to evaluate inside the authenticated X page.
// Returns only numeric tweet identities and an opaque pagination cursor.
export function parseCaptureTimeline(data, kind, filters = {}) {
  const timeline =
    kind === 'likes'
      ? data?.user_result_by_rest_id?.result?.favorites_by_time_timeline_v2?.timeline
      : kind === 'bookmarks'
        ? data?.bookmark_timeline_v2?.timeline
        : kind === 'list'
          ? (data?.list?.tweets_timeline?.timeline ??
            data?.list?.tweets_timeline_v2?.timeline ??
            data?.list?.tweets_timeline ??
            data?.list?.timeline)
          : null;

  if (!Array.isArray(timeline?.instructions)) {
    throw new Error('INVALID_RESPONSE');
  }

  const ids = new Set();
  const entries = [];
  for (const instruction of timeline.instructions) {
    if (Array.isArray(instruction?.entries)) entries.push(...instruction.entries);
    else if (instruction?.entry) entries.push(instruction.entry);
  }

  let cursor = null;
  let scanned = 0;
  for (const entry of entries.slice(0, 500)) {
    const content = entry?.content;
    const cursorType = content?.cursorType ?? content?.cursor_type;
    const cursorValue = content?.value;
    if (cursorType === 'Bottom' && typeof cursorValue === 'string' && cursorValue.length <= 4096) {
      cursor = cursorValue;
    }

    const items = [
      content?.itemContent,
      content?.item?.itemContent,
      ...(Array.isArray(content?.items)
        ? content.items.slice(0, 50).map((item) => item?.item?.itemContent)
        : []),
    ];

    for (const item of items) {
      const candidate = item?.tweet_results?.result;
      const tweet =
        candidate?.__typename === 'TweetWithVisibilityResults' ? candidate.tweet : candidate;
      const identity = tweet?.rest_id;
      const legacy = tweet?.legacy;
      if (
        typeof identity !== 'string' ||
        !/^\d{1,30}$/.test(identity) ||
        !legacy ||
        typeof legacy !== 'object'
      )
        continue;

      scanned += 1;
      if (
        filters.retweets === false &&
        (legacy.retweeted_status_result ||
          legacy.retweeted_status_id_str ||
          tweet.retweeted_status_result)
      )
        continue;
      if (filters.replies === false && legacy.in_reply_to_status_id_str != null) continue;
      if (
        filters.quotes === false &&
        (legacy.is_quote_status || legacy.quoted_status_id_str || tweet.quoted_status_result)
      )
        continue;
      if (
        (filters.minLikes ?? 0) > (legacy.favorite_count ?? 0) ||
        (filters.minRetweets ?? 0) > (legacy.retweet_count ?? 0)
      )
        continue;

      const media = Array.isArray(legacy.extended_entities?.media)
        ? legacy.extended_entities.media
        : Array.isArray(legacy.entities?.media)
          ? legacy.entities.media
          : [];
      const hasVideo = media.some((part) => part?.type === 'video');
      const hasPhoto = media.some((part) => part?.type === 'photo');
      if (
        (filters.media === 'video' && !hasVideo) ||
        (filters.media === 'photo' && !hasPhoto) ||
        (filters.media === 'mixed' && !(hasVideo && hasPhoto))
      )
        continue;
      ids.add(identity);
      if (ids.size === 200) break;
    }
    if (ids.size === 200) break;
  }

  return { tweetIds: [...ids], cursor, scanned };
}

