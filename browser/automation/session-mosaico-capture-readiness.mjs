import { setTimeout as sleep } from 'node:timers/promises';

export async function waitForCaptureReadiness({
  adapter,
  signal,
  deadline,
  timeoutMs = 8000,
  intervalMs = 400,
  now = Date.now,
  pause = sleep,
} = {}) {
  if (
    typeof adapter?.inspect !== 'function' ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 100 ||
    timeoutMs > 15000 ||
    !Number.isSafeInteger(intervalMs) ||
    intervalMs < 50 ||
    intervalMs > 2000
  ) {
    throw new Error('INVALID_READINESS_CONFIG');
  }

  const startedAt = now();

  const expiresAt = Math.min(startedAt + timeoutMs, deadline ?? Infinity);

  let attempts = 0;
  let lastReason = 'ROUTE_UNCONFIRMED';

  function result(reason) {
    return {
      ready: reason === 'OK',
      reason,
      attempts,
      elapsedMs: Math.max(0, now() - startedAt),
    };
  }

  while (now() < expiresAt) {
    if (signal?.aborted) {
      return result('ABORTED');
    }

    attempts++;

    let state;

    try {
      state = await adapter.inspect({
        signal,
        deadline: expiresAt,
      });
    } catch {
      if (signal?.aborted) {
        return result('ABORTED');
      }

      if (now() >= expiresAt) {
        return result('TIME_LIMIT');
      }

      return result('TRANSPORT_UNAVAILABLE');
    }

    if (signal?.aborted) {
      return result('ABORTED');
    }

    if (state?.rateLimited) {
      return result('RATE_LIMITED');
    }

    if (state?.blocked) {
      return result('UPSTREAM_BLOCKED');
    }

    if (now() >= expiresAt) {
      return result('TIME_LIMIT');
    }

    if (state?.identityVerified !== true) {
      return result('ACCOUNT_UNCONFIRMED');
    }

    if (state?.routeVerified === true) {
      return result('OK');
    }

    lastReason = 'ROUTE_UNCONFIRMED';

    const remaining = expiresAt - now();

    if (remaining <= 0) break;

    try {
      await pause(Math.min(intervalMs, remaining), undefined, { signal });
    } catch {
      return result(signal?.aborted ? 'ABORTED' : 'TRANSPORT_UNAVAILABLE');
    }
  }

  return result(
    signal?.aborted
      ? 'ABORTED'
      : deadline !== undefined && now() >= deadline
        ? 'TIME_LIMIT'
        : lastReason,
  );
}
