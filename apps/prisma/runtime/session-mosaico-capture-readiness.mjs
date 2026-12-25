import { setTimeout as sleep } from 'node:timers/promises';

function validateReadinessConfig(adapter, timeoutMs, intervalMs) {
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
}

function classifyReadiness(state, signal, now, expiresAt) {
  if (signal?.aborted) {
    return 'ABORTED';
  }

  if (state?.rateLimited) {
    return 'RATE_LIMITED';
  }

  if (state?.blocked) {
    return 'UPSTREAM_BLOCKED';
  }

  if (now() >= expiresAt) {
    return 'TIME_LIMIT';
  }

  if (state?.identityVerified !== true) {
    return 'ACCOUNT_UNCONFIRMED';
  }

  if (state?.routeVerified === true) {
    if (
      state.contentState === undefined ||
      state.contentState === 'content' ||
      state.contentState === 'empty'
    ) {
      return 'OK';
    }
    return null;
  }

  return null;
}

async function inspectReadiness(adapter, signal, now, expiresAt) {
  let state;

  try {
    state = await adapter.inspect({
      signal,
      deadline: expiresAt,
    });
  } catch {
    if (signal?.aborted) {
      return 'ABORTED';
    }

    if (now() >= expiresAt) {
      return 'TIME_LIMIT';
    }

    return 'TRANSPORT_UNAVAILABLE';
  }

  return classifyReadiness(state, signal, now, expiresAt);
}

async function pauseReadiness(pause, intervalMs, remaining, signal) {
  try {
    await pause(Math.min(intervalMs, remaining), undefined, { signal });
    return null;
  } catch {
    return signal?.aborted ? 'ABORTED' : 'TRANSPORT_UNAVAILABLE';
  }
}

function finalReadinessReason(signal, deadline, now) {
  if (signal?.aborted) {
    return 'ABORTED';
  }

  if (deadline !== undefined && now() >= deadline) {
    return 'TIME_LIMIT';
  }

  return 'ROUTE_UNCONFIRMED';
}

export async function waitForCaptureReadiness({
  adapter,
  signal,
  deadline,
  timeoutMs = 8000,
  intervalMs = 400,
  now = Date.now,
  pause = sleep,
} = {}) {
  validateReadinessConfig(adapter, timeoutMs, intervalMs);

  const startedAt = now();

  const expiresAt = Math.min(startedAt + timeoutMs, deadline ?? Infinity);

  let attempts = 0;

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

    const reason = await inspectReadiness(adapter, signal, now, expiresAt);

    if (reason !== null) {
      return result(reason);
    }

    const remaining = expiresAt - now();

    if (remaining <= 0) {
      break;
    }

    const pauseReason = await pauseReadiness(pause, intervalMs, remaining, signal);

    if (pauseReason !== null) {
      return result(pauseReason);
    }
  }

  return result(finalReadinessReason(signal, deadline, now));
}
