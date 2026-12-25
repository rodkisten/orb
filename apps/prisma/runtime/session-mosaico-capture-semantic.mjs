const validId = (value) => typeof value === 'string' && /^\d{1,30}$/.test(value);

function knownCount(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function completeLegacy(tweet) {
  const legacy = tweet?.legacy;

  return (
    tweet?.__typename === 'Tweet' &&
    validId(tweet.rest_id) &&
    legacy?.id_str === tweet.rest_id &&
    validId(legacy.user_id_str) &&
    typeof legacy.full_text === 'string' &&
    typeof legacy.created_at === 'string' &&
    typeof legacy.is_quote_status === 'boolean' &&
    knownCount(legacy.favorite_count) !== null &&
    knownCount(legacy.retweet_count) !== null &&
    Array.isArray(legacy.entities?.hashtags) &&
    Array.isArray(legacy.entities?.user_mentions)
  );
}

function classifyRetweet(tweet, complete) {
  const legacy = tweet.legacy;

  if (
    legacy.retweeted_status_result ||
    legacy.retweeted_status_id_str ||
    tweet.retweeted_status_result
  ) {
    return true;
  }

  if (!complete) return null;

  return false;
}

function classifyReply(legacy, complete) {
  if (validId(legacy.in_reply_to_status_id_str) || validId(legacy.in_reply_to_user_id_str)) {
    return true;
  }

  if (!complete) return null;

  return false;
}

function classifyQuote(tweet, complete) {
  const legacy = tweet.legacy;

  if (
    legacy.is_quote_status === true ||
    legacy.quoted_status_id_str ||
    tweet.quoted_status_result
  ) {
    return true;
  }

  return complete && legacy.is_quote_status === false ? false : null;
}

function classifyMedia(legacy, complete) {
  const media = legacy.extended_entities?.media ?? legacy.entities?.media;

  if (!Array.isArray(media)) {
    return {
      video: complete ? false : null,
      photo: complete ? false : null,
    };
  }

  const knownTypes = new Set(['video', 'photo', 'animated_gif']);

  const known = media.every((part) => knownTypes.has(part?.type));

  function contains(type) {
    if (media.some((part) => part?.type === type)) {
      return true;
    }

    return complete && known ? false : null;
  }

  return {
    video: contains('video'),
    photo: contains('photo'),
  };
}

export function semanticObservation(tweet) {
  if (!validId(tweet?.rest_id) || !tweet?.legacy) {
    return null;
  }

  const legacy = tweet.legacy;
  const complete = completeLegacy(tweet);

  return {
    id: tweet.rest_id,
    metadata: {
      retweet: classifyRetweet(tweet, complete),
      reply: classifyReply(legacy, complete),
      quote: classifyQuote(tweet, complete),
      likes: knownCount(legacy.favorite_count),
      retweets: knownCount(legacy.retweet_count),
      ...classifyMedia(legacy, complete),
    },
  };
}
