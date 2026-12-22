const sourcePattern = /^(likes|bookmarks|list:\d{1,30})$/;

const blockedReasons = new Set([
  'ABORTED',
  'LEASE_LOST',
  'ACCOUNT_UNCONFIRMED',
  'ROUTE_UNCONFIRMED',
  'UPSTREAM_BLOCKED',
  'RATE_LIMITED',
  'AUTHORIZATION_FAILED',
  'FORBIDDEN',
]);

const fallbackReasons = new Set([
  'CONTRACT_UNAVAILABLE',
  'CONTRACT_DRIFT',
  'PROVIDER_UNAVAILABLE',
  'UNSUPPORTED_SOURCE',
]);

const successfulReasons = new Set([
  'OK',
  'POST_LIMIT',
  'SCROLL_LIMIT',
  'NO_NEW_POSTS',
  'NO_SCROLL_MOVEMENT',
  'SOURCE_EXHAUSTED',
]);

function validSource(sourceId) {
  return typeof sourceId === 'string' && sourcePattern.test(sourceId);
}

function validAccount(accountId) {
  return typeof accountId === 'string' && /^\d{1,30}$/.test(accountId);
}

function validateInput(input) {
  if (!input || !validSource(input.sourceId) || !validAccount(input.accountId)) {
    throw new Error('INVALID_CAPTURE_JOB');
  }

  if (
    input.leaseUntil !== undefined &&
    (!Number.isSafeInteger(input.leaseUntil) || input.leaseUntil <= 0)
  ) {
    throw new Error('INVALID_CAPTURE_LEASE');
  }
}

function stopReason(input, now) {
  if (input.signal?.aborted) {
    return 'ABORTED';
  }

  if (input.leaseUntil !== undefined && now() >= input.leaseUntil - 5000) {
    return 'LEASE_LOST';
  }

  return null;
}

function failure(reason, attempts) {
  return {
    strategy: null,
    reason,
    eligible: false,
    complete: false,
    matched: [],
    checkpoint: null,
    checkpointAdvance: false,
    attempts: [...attempts],
  };
}

function normalizeResult(result, strategy, attempts) {
  if (
    !result ||
    typeof result.reason !== 'string' ||
    typeof result.eligible !== 'boolean' ||
    typeof result.complete !== 'boolean' ||
    !Array.isArray(result.matched) ||
    result.matched.length > 200
  ) {
    return failure('INVALID_PROVIDER_RESULT', attempts);
  }

  const eligible = result.eligible && successfulReasons.has(result.reason);

  const complete = strategy === 'authorized' && eligible && result.complete;

  return {
    ...result,
    strategy,
    eligible,
    complete,
    matched: eligible ? result.matched : [],
    checkpoint: eligible ? (result.checkpoint ?? null) : null,
    checkpointAdvance: complete && result.checkpoint != null,
    attempts: [...attempts],
  };
}

export function createCaptureRouter({ authorized, dom, now = Date.now } = {}) {
  if (
    typeof dom?.run !== 'function' ||
    (authorized !== undefined && typeof authorized?.run !== 'function')
  ) {
    throw new Error('INVALID_CAPTURE_PROVIDER');
  }

  async function run(input) {
    validateInput(input);

    const attempts = [];

    const providers = authorized
      ? [
          ['authorized', authorized],
          ['dom', dom],
        ]
      : [['dom', dom]];

    for (const [strategy, provider] of providers) {
      const stopped = stopReason(input, now);

      if (stopped) {
        return failure(stopped, attempts);
      }

      let result;

      try {
        result = await provider.run(input);
      } catch {
        attempts.push({
          strategy,
          reason: 'TRANSPORT_UNAVAILABLE',
        });

        return failure(stopReason(input, now) ?? 'TRANSPORT_UNAVAILABLE', attempts);
      }

      const reason = typeof result?.reason === 'string' ? result.reason : 'INVALID_PROVIDER_RESULT';

      attempts.push({ strategy, reason });

      const after = stopReason(input, now);

      if (after) {
        return failure(after, attempts);
      }

      if (blockedReasons.has(reason)) {
        return failure(reason, attempts);
      }

      if (
        strategy === 'authorized' &&
        fallbackReasons.has(reason) &&
        result?.eligible === false &&
        Array.isArray(result.matched) &&
        result.matched.length === 0
      ) {
        continue;
      }

      return normalizeResult(result, strategy, attempts);
    }

    return failure('PROVIDER_UNAVAILABLE', attempts);
  }

  return { run };
}
