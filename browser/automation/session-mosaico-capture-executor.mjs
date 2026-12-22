import { createDomAccumulator } from './session-mosaico-capture-dom.mjs';

export const captureDefaults = Object.freeze({
  maxPosts: 100,
  maxScrolls: 12,
  maxIdleRounds: 3,
  maxDurationMs: 90000,
  scrollDistance: 1200,
});

export function normalizeCaptureBudget(input = {}) {
  const budget = {
    ...captureDefaults,
    ...input,
  };

  const bounds = {
    maxPosts: [1, 200],
    maxScrolls: [0, 30],
    maxIdleRounds: [1, 5],
    maxDurationMs: [1000, 180000],
    scrollDistance: [100, 2500],
  };

  for (const [key, [min, max]] of Object.entries(bounds)) {
    const value = budget[key];

    if (!Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error('INVALID_CAPTURE_BUDGET');
    }
  }

  return Object.fromEntries(Object.keys(bounds).map((key) => [key, budget[key]]));
}

export function createDomCaptureExecutor({ adapter, now = Date.now }) {
  for (const key of ['inspect', 'snapshot', 'scroll']) {
    if (typeof adapter?.[key] !== 'function') {
      throw new Error('INVALID_CAPTURE_ADAPTER');
    }
  }

  async function run({ filters = {}, budget: input = {}, signal, leaseUntil, onProgress } = {}) {
    const budget = normalizeCaptureBudget(input);

    const accumulator = createDomAccumulator({
      maxPosts: budget.maxPosts,
      now,
    });

    const startedAt = now();
    const deadline = startedAt + budget.maxDurationMs;

    let scrolls = 0;
    let idleRounds = 0;
    let snapshots = 0;
    let reason = 'SCROLL_LIMIT';
    let verified = false;

    function stopReason() {
      if (signal?.aborted) return 'ABORTED';

      if (Number.isFinite(leaseUntil) && now() >= leaseUntil - 5000) {
        return 'LEASE_LOST';
      }

      if (now() >= deadline) {
        return 'TIME_LIMIT';
      }

      return null;
    }

    async function inspect() {
      const state = await adapter.inspect({
        signal,
        deadline,
      });

      if (state?.blocked) {
        return 'UPSTREAM_BLOCKED';
      }

      if (state?.rateLimited) {
        return 'RATE_LIMITED';
      }

      if (state?.identityVerified !== true) {
        return 'ACCOUNT_UNCONFIRMED';
      }

      if (state?.routeVerified !== true) {
        return 'ROUTE_UNCONFIRMED';
      }

      return null;
    }

    try {
      while (true) {
        const before = stopReason();

        if (before) {
          reason = before;
          break;
        }

        const stateError = await inspect();

        if (stateError) {
          reason = stateError;
          verified = false;
          break;
        }

        verified = true;

        const afterInspect = stopReason();

        if (afterInspect) {
          reason = afterInspect;
          break;
        }

        const snapshot = await adapter.snapshot({
          signal,
          deadline,
        });

        const afterSnapshot = stopReason();

        if (afterSnapshot) {
          reason = afterSnapshot;
          break;
        }

        const snapshotError = await inspect();

        if (snapshotError) {
          reason = snapshotError;
          verified = false;
          break;
        }

        const afterVerification = stopReason();

        if (afterVerification) {
          reason = afterVerification;
          break;
        }

        const result = accumulator.ingest(snapshot.rows);

        snapshots++;

        idleRounds = result.added === 0 ? idleRounds + 1 : 0;

        await onProgress?.({
          snapshots,
          scrolls,
          idleRounds,
          unique: result.total,
          added: result.added,
          elapsedMs: now() - startedAt,
        });

        if (result.full) {
          reason = 'POST_LIMIT';
          break;
        }

        if (idleRounds >= budget.maxIdleRounds) {
          reason = 'NO_NEW_POSTS';
          break;
        }

        if (scrolls >= budget.maxScrolls) {
          reason = 'SCROLL_LIMIT';
          break;
        }

        const beforeScroll = stopReason();

        if (beforeScroll) {
          reason = beforeScroll;
          break;
        }

        const movement = await adapter.scroll({
          distance: budget.scrollDistance,
          signal,
          deadline,
        });

        scrolls++;

        if (movement?.moved === false) {
          reason = 'NO_SCROLL_MOVEMENT';
          break;
        }
      }
    } catch {
      reason = stopReason() ?? 'TRANSPORT_UNAVAILABLE';
      verified = false;
    }

    if (verified) {
      try {
        const stopped = stopReason();

        if (stopped && stopped !== 'TIME_LIMIT') {
          reason = stopped;
          verified = false;
        } else if (stopped === 'TIME_LIMIT') {
          reason = stopped;
          verified = false;
        } else {
          const finalError = await inspect();

          if (finalError) {
            reason = finalError;
            verified = false;
          }

          const finalStop = stopReason();

          if (finalStop) {
            reason = finalStop;
            verified = false;
          }
        }
      } catch {
        reason = stopReason() ?? 'TRANSPORT_UNAVAILABLE';
        verified = false;
      }
    }

    const result = accumulator.result(filters);

    const unsafe = new Set([
      'ABORTED',
      'TIME_LIMIT',
      'LEASE_LOST',
      'ACCOUNT_UNCONFIRMED',
      'ROUTE_UNCONFIRMED',
      'UPSTREAM_BLOCKED',
      'RATE_LIMITED',
      'TRANSPORT_UNAVAILABLE',
    ]);

    const eligible =
      verified &&
      !unsafe.has(reason) &&
      !signal?.aborted &&
      (!Number.isFinite(leaseUntil) || now() < leaseUntil - 5000);

    return {
      strategy: 'dom',
      reason,
      eligible,
      complete: false,
      elapsedMs: now() - startedAt,
      scrolls,
      snapshots,
      scanned: result.scanned,
      unique: result.unique,
      duplicates: result.duplicates,
      evidence: result.evidence,
      matched: eligible ? result.matched : [],
      excluded: result.excluded,
      unknown: result.unknown,
      checkpoint: {
        strategy: 'dom',
        version: 1,
        scrolls,
        snapshots,
      },
    };
  }

  return { run };
}
