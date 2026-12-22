import { sanitizeCaptureFilters } from './session-mosaico-capture-settings.mjs';

const numericId = /^\d{1,30}$/;

const sourcePattern = /^(likes|bookmarks|list:\d{1,30})$/;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const safeReasons = new Set([
  'NOT_DUE',
  'ABORTED',
  'LEASE_LOST',
  'RATE_LIMITED',
  'UPSTREAM_BLOCKED',
  'ACCOUNT_UNCONFIRMED',
  'ROUTE_UNCONFIRMED',
  'ACCOUNT_MISMATCH',
  'AUTHORIZATION_FAILED',
  'FORBIDDEN',
  'CONTRACT_UNAVAILABLE',
  'CONTRACT_DRIFT',
  'PROVIDER_UNAVAILABLE',
  'UNSUPPORTED_SOURCE',
  'TRANSPORT_UNAVAILABLE',
  'INVALID_SETTINGS',
  'INVALID_RESPONSE',
  'INVALID_PROVIDER_RESULT',
  'TIME_LIMIT',
]);

function validId(value) {
  return typeof value === 'string' && numericId.test(value);
}

function validCursor(value) {
  return value === null || (typeof value === 'string' && value.length <= 4096);
}

function safeCode(value) {
  return safeReasons.has(value) ? value : 'TRANSPORT_UNAVAILABLE';
}

function failure(code) {
  return {
    code: safeCode(code),
    recorded: 0,
    newDeliveries: 0,
  };
}

function validateJob(job) {
  return (
    job &&
    validId(job.accountId) &&
    typeof job.sourceId === 'string' &&
    sourcePattern.test(job.sourceId) &&
    typeof job.sessionId === 'string' &&
    uuid.test(job.sessionId)
  );
}

function validateClaim(claim) {
  return (
    claim?.code === 'OK' &&
    typeof claim.leaseToken === 'string' &&
    uuid.test(claim.leaseToken) &&
    Number.isSafeInteger(claim.lease_until) &&
    validCursor(claim.cursor) &&
    typeof claim.filters_json === 'string' &&
    claim.filters_json.length <= 4096
  );
}

function extractIds(matched) {
  if (
    !Array.isArray(matched) ||
    matched.length > 200 ||
    matched.some((post) => !validId(post?.id))
  ) {
    throw new Error('INVALID_PROVIDER_RESULT');
  }

  return [...new Set(matched.map((post) => post.id))];
}

function selectCursor(result, previous) {
  if (
    result.strategy !== 'authorized' ||
    result.complete !== true ||
    result.checkpointAdvance !== true
  ) {
    return previous;
  }

  if (
    !result.checkpoint ||
    !Object.hasOwn(result.checkpoint, 'cursor') ||
    !validCursor(result.checkpoint.cursor)
  ) {
    throw new Error('INVALID_PROVIDER_RESULT');
  }

  return result.checkpoint.cursor;
}

export function createCaptureCoordinator({ capture, router, verifyIdentity, now = Date.now } = {}) {
  if (
    typeof capture?.claim !== 'function' ||
    typeof capture?.page !== 'function' ||
    typeof router?.run !== 'function' ||
    typeof verifyIdentity !== 'function'
  ) {
    throw new Error('INVALID_COORDINATOR');
  }

  const active = new Set();

  async function run(job, { signal } = {}) {
    if (!validateJob(job)) {
      return { code: 'INVALID_REQUEST' };
    }

    const key = job.accountId + ':' + job.sourceId;

    if (active.has(key)) {
      return { code: 'CAPTURE_BUSY' };
    }

    active.add(key);

    let claim;

    function stopReason() {
      if (signal?.aborted) {
        return 'ABORTED';
      }

      if (claim && now() >= claim.lease_until - 5000) {
        return 'LEASE_LOST';
      }

      return null;
    }

    try {
      const initialStop = stopReason();

      if (initialStop) {
        return failure(initialStop);
      }

      const identity = await verifyIdentity({
        ...job,
        signal,
      });

      if (identity?.verified !== true || identity.accountId !== job.accountId) {
        return failure('ACCOUNT_UNCONFIRMED');
      }

      if (stopReason()) {
        return failure(stopReason());
      }

      const acquired = await capture.claim(job);

      if (acquired?.code !== 'OK') {
        return failure(acquired?.code);
      }

      if (!validateClaim(acquired)) {
        return failure('INVALID_RESPONSE');
      }

      claim = acquired;

      const filters = sanitizeCaptureFilters(claim.filters_json);

      if (stopReason()) {
        return failure(stopReason());
      }

      const result = await router.run({
        sessionId: job.sessionId,
        accountId: job.accountId,
        sourceId: job.sourceId,
        filters,
        cursor: claim.cursor,
        leaseUntil: claim.lease_until,
        signal,
      });

      if (stopReason()) {
        return failure(stopReason());
      }

      if (result?.eligible !== true) {
        return failure(result?.reason);
      }

      if (!['dom', 'authorized'].includes(result.strategy)) {
        return failure('INVALID_PROVIDER_RESULT');
      }

      const tweetIds = extractIds(result.matched);

      const cursor = selectCursor(result, claim.cursor);

      const finalIdentity = await verifyIdentity({
        ...job,
        signal,
      });

      if (finalIdentity?.verified !== true || finalIdentity.accountId !== job.accountId) {
        return failure('ACCOUNT_UNCONFIRMED');
      }

      if (stopReason()) {
        return failure(stopReason());
      }

      const saved = await capture.page({
        accountId: job.accountId,
        sourceId: job.sourceId,
        leaseToken: claim.leaseToken,
        cursor,
        tweetIds,
      });

      if (saved?.code !== 'OK') {
        return failure(saved?.code);
      }

      if (
        !Number.isSafeInteger(saved.recorded) ||
        saved.recorded < 0 ||
        saved.recorded > tweetIds.length ||
        !Number.isSafeInteger(saved.newDeliveries) ||
        saved.newDeliveries < 0 ||
        saved.newDeliveries > saved.recorded
      ) {
        return failure('INVALID_RESPONSE');
      }

      return {
        code: 'OK',
        strategy: result.strategy,
        recorded: saved.recorded,
        newDeliveries: saved.newDeliveries,
        scanned: Number.isSafeInteger(result.scanned)
          ? Math.max(0, result.scanned)
          : tweetIds.length,
        hasNextPage: cursor !== null,
        complete: result.strategy === 'authorized' && result.complete === true,
        checkpointAdvanced: cursor !== claim.cursor,
      };
    } catch (error) {
      return failure(stopReason() ?? error?.message);
    } finally {
      active.delete(key);
    }
  }

  return { run };
}
