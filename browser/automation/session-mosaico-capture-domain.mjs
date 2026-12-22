import { connectPage } from './x3-cdp.mjs';
import { getTargets, selectTarget } from './session-mosaico-domain.mjs';
import { captureKind, resolveCaptureContract } from './session-mosaico-capture-contract.mjs';
import { discoverXBearer, xCapturePageOperation } from './session-mosaico-capture-browser.mjs';
import { parseCaptureTimeline } from './session-mosaico-capture-parser.mjs';

const numericId = /^\d{1,30}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validCaptureParams(params) {
  return (
    params &&
    typeof params === 'object' &&
    !Array.isArray(params) &&
    Object.keys(params).length === 3 &&
    ['sessionId', 'accountId', 'sourceId'].every((key) => Object.hasOwn(params, key)) &&
    uuid.test(params.sessionId) &&
    numericId.test(params.accountId) &&
    captureKind(params.sourceId) !== null
  );
}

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

export function cleanCapturePage(value, input) {
  if (
    value?.code === 'OK' &&
    Array.isArray(value.tweetIds) &&
    value.tweetIds.length <= 200 &&
    value.tweetIds.every((tweetId) => numericId.test(tweetId)) &&
    (value.cursor === null || (typeof value.cursor === 'string' && value.cursor.length <= 4096)) &&
    Number.isSafeInteger(value.scanned) &&
    value.scanned >= 0
  )
    return {
      code: 'OK',
      tweetIds: [...new Set(value.tweetIds)],
      cursor: value.cursor,
      scanned: value.scanned,
      until: Number.isSafeInteger(value.until) && value.until > 0 ? value.until : 0,
    };

  if (value?.code === 'OK' && input?.action === 'identity')
    return numericId.test(value.accountId)
      ? { code: 'OK', accountId: value.accountId }
      : { code: 'INVALID_RESPONSE' };

  const codes = new Set([
    'ORIGIN_MISMATCH',
    'ACCOUNT_MISMATCH',
    'CONTRACT_DRIFT',
    'CLIENT_UNAVAILABLE',
    'TEMPLATE_UNAVAILABLE',
    'LEASE_LOST',
    'UPSTREAM_REJECTED',
    'GRAPHQL_REJECTED',
    'INVALID_RESPONSE',
    'TRANSPORT_UNAVAILABLE',
  ]);
  if (
    value?.code === 'RATE_LIMITED' &&
    Number.isSafeInteger(value.until) &&
    value.until > Date.now()
  )
    return { code: 'RATE_LIMITED', until: value.until };
  return {
    code: codes.has(value?.code) ? value.code : 'INVALID_RESPONSE',
  };
}

export function createMosaicoCaptureDomain({
  daemon,
  registry,
  authorize,
  fetchTargets = getTargets,
  connect = connectPage,
}) {
  if (
    !registry ||
    typeof authorize?.capture?.claim !== 'function' ||
    typeof authorize.capture.page !== 'function'
  )
    throw new Error('SERVICE_UNAVAILABLE');

  async function run(params, { signal: requestSignal } = {}) {
    if (!validCaptureParams(params)) return { code: 'INVALID_REQUEST' };

    try {
      const tabId = await daemon.tabId(params.sessionId);
      return await daemon.run(params.sessionId, async (_page, sessionSignal) => {
        const signal = requestSignal
          ? AbortSignal.any([sessionSignal, requestSignal])
          : sessionSignal;

        signal.throwIfAborted();
        signal.throwIfAborted();
        const target = selectTarget(await fetchTargets(), tabId);
        if (!target) return { code: 'ORIGIN_MISMATCH' };

        const cdp = await connect(target, { timeoutMs: 90000 });
        try {
          async function evaluate(input) {
            signal.throwIfAborted();
            const expression =
              '(' +
              xCapturePageOperation.toString() +
              ')(' +
              JSON.stringify(input) +
              ',(' +
              parseCaptureTimeline.toString() +
              '),(' +
              discoverXBearer.toString() +
              '))';
            const result = await cdp.send('Runtime.evaluate', {
              expression,
              awaitPromise: true,
              returnByValue: true,
            });
            signal.throwIfAborted();
            return cleanCapturePage(result?.result?.value, input);
          }

          const identity = await evaluate({
            action: 'identity',
            accountId: params.accountId,
          });
          if (identity.code !== 'OK') return identity;
          if (identity.accountId !== params.accountId) return { code: 'ACCOUNT_MISMATCH' };

          const contract = await resolveCaptureContract(registry, params.sourceId);
          const claim = await authorize.capture.claim(params);
          if (claim.code !== 'OK') return claim;
          const filters = sanitizeCaptureFilters(claim.filters_json);
          if (claim.lease_until <= Date.now() + 5000) return { code: 'LEASE_LOST' };

          const response = await evaluate({
            action: 'page',
            accountId: params.accountId,
            sourceId: params.sourceId,
            kind: captureKind(params.sourceId),
            contract,
            filters,
            cursor: claim.cursor,
            leaseUntil: claim.lease_until,
          });
          if (response.code !== 'OK') return response;
          if (response.until > Date.now()) return { code: 'RATE_LIMITED', until: response.until };
          if (Date.now() >= claim.lease_until - 5000) return { code: 'LEASE_LOST' };

          const saved = await authorize.capture.page({
            accountId: params.accountId,
            sourceId: params.sourceId,
            leaseToken: claim.leaseToken,
            cursor: response.cursor,
            tweetIds: response.tweetIds,
          });
          if (saved.code !== 'OK') return saved;
          return {
            code: 'OK',
            recorded: saved.recorded,
            newDeliveries: saved.newDeliveries,
            scanned: response.scanned,
            hasNextPage: response.cursor !== null,
          };
        } finally {
          cdp.close();
        }
      });
    } catch (error) {
      const known = new Set([
        'CONTRACT_UNAVAILABLE',
        'CONTRACT_DRIFT',
        'INVALID_SETTINGS',
        'LEASE_LOST',
        'INVALID_RESPONSE',
      ]);
      return {
        code: known.has(error?.message) ? error.message : 'TRANSPORT_UNAVAILABLE',
      };
    }
  }
  return { run };
}
