const numericId = /^\d{1,30}$/;
const sourceName = /^(likes|bookmarks|list:\d{1,30})$/;
const tokenPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createMosaicoCaptureClient({ origin, token, fetchImpl = fetch }) {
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
    async release(input) {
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
    },
    async page(input) {
      if (
        !tokenPattern.test(input.leaseToken) ||
        (input.cursor !== null &&
          (typeof input.cursor !== 'string' || input.cursor.length > 4096)) ||
        !Array.isArray(input.tweetIds) ||
        input.tweetIds.length > 200 ||
        !input.tweetIds.every((tweetId) => numericId.test(tweetId))
      )
        throw new Error('INVALID_REQUEST');
      const result = await request(resource(input) + '/pages', {
        leaseToken: input.leaseToken,
        cursor: input.cursor,
        tweetIds: input.tweetIds,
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
