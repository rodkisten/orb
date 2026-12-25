const numericId = /^\d{1,30}$/;
const sourceName = /^(likes|bookmarks|list:\d{1,30})$/;
const tokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function validId(value) {
  return typeof value === 'string' && numericId.test(value);
}

function validCursor(value) {
  return value === null || (typeof value === 'string' && value.length <= 4096);
}

function validTweet(tweet) {
  return Boolean(
    tweet &&
    typeof tweet === 'object' &&
    !Array.isArray(tweet) &&
    Object.keys(tweet).every((key) => key === 'tweetId' || key === 'authorId') &&
    validId(tweet.tweetId) &&
    (!Object.hasOwn(tweet, 'authorId') || validId(tweet.authorId)),
  );
}

function validBatch(values, validate) {
  return Array.isArray(values) && values.length <= 200 && values.every(validate);
}

function normalizePagePayload(input, supportsAuthorIdentity) {
  const enriched = Object.hasOwn(input, 'tweets');
  const legacy = Object.hasOwn(input, 'tweetIds');

  if (
    enriched === legacy ||
    typeof input.leaseToken !== 'string' ||
    !tokenPattern.test(input.leaseToken) ||
    !validCursor(input.cursor)
  ) {
    throw new Error('INVALID_REQUEST');
  }

  if (enriched) {
    if (supportsAuthorIdentity !== true || !validBatch(input.tweets, validTweet)) {
      throw new Error('INVALID_REQUEST');
    }

    return { tweets: input.tweets };
  }

  if (!validBatch(input.tweetIds, validId)) {
    throw new Error('INVALID_REQUEST');
  }

  return { tweetIds: input.tweetIds };
}

async function releaseCapture(input, request, resource) {
  const reasons = new Set([
    'ABORTED',
    'RATE_LIMITED',
    'TIME_LIMIT',
    'TRANSPORT_UNAVAILABLE',
    'ACCOUNT_UNCONFIRMED',
    'ROUTE_UNCONFIRMED',
    'UPSTREAM_BLOCKED',
    'INVALID_SETTINGS',
    'INVALID_RESPONSE',
    'INVALID_PROVIDER_RESULT',
    'PROVIDER_UNAVAILABLE',
    'CONTRACT_UNAVAILABLE',
    'CONTRACT_DRIFT',
  ]);

  if (
    typeof input.leaseToken !== 'string' ||
    !tokenPattern.test(input.leaseToken) ||
    !reasons.has(input.reason) ||
    (input.until !== undefined && (!Number.isSafeInteger(input.until) || input.until <= 0))
  ) {
    throw new Error('INVALID_REQUEST');
  }

  const result = await request(resource(input) + '/release', {
    leaseToken: input.leaseToken,
    reason: input.reason,
    ...(input.until === undefined ? {} : { until: input.until }),
  });

  if (result.code === 'CONFLICT') {
    return { code: 'LEASE_LOST' };
  }

  if (
    result.released !== true ||
    !Number.isSafeInteger(result.nextRunAt) ||
    result.nextRunAt <= 0
  ) {
    throw new Error('INVALID_RESPONSE');
  }

  return {
    code: 'OK',
    nextRunAt: result.nextRunAt,
  };
}

export function createMosaicoCaptureClient({
  origin,
  token,
  fetchImpl = fetch,
  supportsAuthorIdentity = false,
}) {
  if (
    !['https://dev.mosaico.migos.club', 'https://mosaico.migos.club'].includes(origin) ||
    typeof token !== 'string' ||
    token.length < 32
  )
    throw new Error('INVALID_CONFIGURATION');

  async function request(path, body) {
    const response = await fetchImpl(origin + path, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (response.status === 409) return { code: 'CONFLICT' };
    if (!response.ok) throw new Error('CAPTURE_API_UNAVAILABLE');
    const data = await response.text();
    if (data.length > 65536) throw new Error('INVALID_RESPONSE');
    try {
      return JSON.parse(data);
    } catch {
      throw new Error('INVALID_RESPONSE');
    }
  }

  function resource({ accountId, sourceId }) {
    if (!numericId.test(accountId) || !sourceName.test(sourceId))
      throw new Error('INVALID_REQUEST');
    return '/v1/captures/' + accountId + '/sources/' + encodeURIComponent(sourceId);
  }

  return {
    supportsAuthorIdentity: supportsAuthorIdentity === true,
    async claim(input) {
      const result = await request(resource(input) + '/claim');
      if (result.code === 'CONFLICT') return { code: 'NOT_DUE' };
      if (
        !tokenPattern.test(result.leaseToken) ||
        !Number.isSafeInteger(result.lease_until) ||
        result.lease_until <= Date.now() ||
        typeof result.filters_json !== 'string' ||
        result.filters_json.length > 4096 ||
        (result.cursor !== null &&
          (typeof result.cursor !== 'string' || result.cursor.length > 4096))
      )
        throw new Error('INVALID_RESPONSE');
      return { code: 'OK', ...result };
    },
    release(input) {
      return releaseCapture(input, request, resource);
    },
    async page(input) {
      const payload = normalizePagePayload(input, supportsAuthorIdentity);

      const result = await request(resource(input) + '/pages', {
        leaseToken: input.leaseToken,
        cursor: input.cursor,
        ...payload,
      });
      if (result.code === 'CONFLICT') return { code: 'LEASE_LOST' };
      if (
        !Number.isSafeInteger(result.recorded) ||
        result.recorded < 0 ||
        !Number.isSafeInteger(result.newDeliveries) ||
        result.newDeliveries < 0
      )
        throw new Error('INVALID_RESPONSE');
      return {
        code: 'OK',
        recorded: result.recorded,
        newDeliveries: result.newDeliveries,
      };
    },
  };
}
