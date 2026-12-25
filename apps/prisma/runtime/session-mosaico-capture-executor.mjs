import { summarizeCaptureResult } from './session-mosaico-capture-content.mjs';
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

const unsafeReasons = new Set([
  'ABORTED',
  'TIME_LIMIT',
  'LEASE_LOST',
  'ACCOUNT_UNCONFIRMED',
  'ROUTE_UNCONFIRMED',
  'UPSTREAM_BLOCKED',
  'RATE_LIMITED',
  'TRANSPORT_UNAVAILABLE',
]);

function createCaptureContext(adapter, now, options) {
  const { filters = {}, budget: input = {}, signal, leaseUntil, onProgress } = options;

  const budget = normalizeCaptureBudget(input);

  const accumulator = createDomAccumulator({
    maxPosts: budget.maxPosts,
    now,
  });

  const startedAt = now();
  const deadline = startedAt + budget.maxDurationMs;

  return {
    adapter,
    now,
    filters,
    budget,
    signal,
    leaseUntil,
    onProgress,
    accumulator,
    startedAt,
    deadline,
    scrolls: 0,
    idleRounds: 0,
    snapshots: 0,
    reason: 'SCROLL_LIMIT',
    verified: false,
  };
}

function stopReason(context) {
  const { signal, leaseUntil, now, deadline } = context;

  if (signal?.aborted) return 'ABORTED';

  if (Number.isFinite(leaseUntil) && now() >= leaseUntil - 5000) {
    return 'LEASE_LOST';
  }

  if (now() >= deadline) return 'TIME_LIMIT';

  return null;
}

async function inspectCapture(context) {
  const { adapter, signal, deadline } = context;

  const state = await adapter.inspect({
    signal,
    deadline,
  });

  if (state?.blocked) return 'UPSTREAM_BLOCKED';

  if (state?.rateLimited) return 'RATE_LIMITED';

  if (state?.identityVerified !== true) {
    return 'ACCOUNT_UNCONFIRMED';
  }

  if (state?.routeVerified !== true) {
    return 'ROUTE_UNCONFIRMED';
  }

  return null;
}

async function verifyCapture(context) {
  const stopped = stopReason(context);

  if (stopped) return stopped;

  const error = await inspectCapture(context);

  if (error) {
    context.verified = false;
    return error;
  }

  context.verified = true;

  return stopReason(context);
}

async function readCaptureSnapshot(context) {
  const { adapter, signal, deadline } = context;

  const before = await verifyCapture(context);

  if (before) return { reason: before };

  const snapshot = await adapter.snapshot({
    signal,
    deadline,
  });

  const after = await verifyCapture(context);

  if (after) return { reason: after };

  return { snapshot };
}

async function recordCaptureSnapshot(context, snapshot) {
  const result = context.accumulator.ingest(snapshot.rows);

  context.snapshots++;

  context.idleRounds = result.added === 0 ? context.idleRounds + 1 : 0;

  await context.onProgress?.({
    snapshots: context.snapshots,
    scrolls: context.scrolls,
    idleRounds: context.idleRounds,
    unique: result.total,
    added: result.added,
    elapsedMs: context.now() - context.startedAt,
  });

  return result;
}

function captureLimit(context, result) {
  if (result.full) return 'POST_LIMIT';

  if (context.idleRounds >= context.budget.maxIdleRounds) {
    return 'NO_NEW_POSTS';
  }

  if (context.scrolls >= context.budget.maxScrolls) {
    return 'SCROLL_LIMIT';
  }

  return stopReason(context);
}

async function scrollCapture(context) {
  const { adapter, budget, signal, deadline } = context;

  const movement = await adapter.scroll({
    distance: budget.scrollDistance,
    signal,
    deadline,
  });

  context.scrolls++;

  if (movement?.moved === false) {
    context.stalledScrolls = (context.stalledScrolls ?? 0) + 1;
    if (context.stalledScrolls >= 3) {
      return 'NO_SCROLL_MOVEMENT';
    }
  } else {
    context.stalledScrolls = 0;
  }

  return null;
}

async function captureRound(context) {
  const { snapshot, reason } = await readCaptureSnapshot(context);

  if (reason) return reason;

  const result = await recordCaptureSnapshot(context, snapshot);

  const limit = captureLimit(context, result);

  if (limit) return limit;

  return scrollCapture(context);
}

function captureFailure(context) {
  context.reason = stopReason(context) ?? 'TRANSPORT_UNAVAILABLE';

  context.verified = false;
}

async function executeCaptureLoop(context) {
  try {
    while (true) {
      const reason = await captureRound(context);

      if (reason) {
        context.reason = reason;
        return;
      }
    }
  } catch {
    captureFailure(context);
  }
}

async function verifyFinalState(context) {
  if (!context.verified) return;

  try {
    const reason = await verifyCapture(context);

    if (reason) {
      context.reason = reason;
      context.verified = false;
    }
  } catch {
    captureFailure(context);
  }
}

function isCaptureEligible(context) {
  const { verified, reason, signal, leaseUntil, now } = context;

  return (
    verified &&
    !unsafeReasons.has(reason) &&
    !signal?.aborted &&
    (!Number.isFinite(leaseUntil) || now() < leaseUntil - 5000)
  );
}

function reconcileMatchedAuthors(context, result, eligible) {
  if (!eligible) return [];

  if (typeof context.adapter.finalizeAuthors === 'function') {
    return context.adapter.finalizeAuthors(result.matched);
  }

  return result.matched;
}

function reconcileSemanticEvidence(context) {
  if (!isCaptureEligible(context)) return null;

  if (typeof context.adapter.semanticEvidence !== 'function') {
    return null;
  }

  const evidence = context.adapter.semanticEvidence();

  if (!evidence || evidence.metrics?.incomplete) {
    return evidence?.metrics ?? null;
  }

  return {
    ...evidence.metrics,
    ...context.accumulator.enrich(evidence.rows),
  };
}

function buildCaptureResult(context) {
  const semantic = reconcileSemanticEvidence(context);
  const result = context.accumulator.result(context.filters);

  const eligible = isCaptureEligible(context);

  const matched = reconcileMatchedAuthors(context, result, eligible);

  return {
    strategy: 'dom',
    reason: context.reason,
    eligible,
    complete: false,
    elapsedMs: context.now() - context.startedAt,
    scrolls: context.scrolls,
    snapshots: context.snapshots,
    scanned: result.scanned,
    unique: result.unique,
    duplicates: result.duplicates,
    evidence: {
      ...result.evidence,
      semantic,
    },
    matched,
    excluded: result.excluded,
    unknown: result.unknown,
    checkpoint: {
      strategy: 'dom',
      version: 1,
      scrolls: context.scrolls,
      snapshots: context.snapshots,
    },
  };
}

async function runCapture(adapter, now, options) {
  const context = createCaptureContext(adapter, now, options);

  await executeCaptureLoop(context);
  await verifyFinalState(context);

  const result = buildCaptureResult(context);

  try {
    console.log(
      JSON.stringify({
        service: 'prisma-capture-metrics',
        event: 'dom-result',
        ...summarizeCaptureResult(result),
      }),
    );
  } catch {
    // Telemetry must not change capture behavior.
  }

  return result;
}

export function createDomCaptureExecutor({ adapter, now = Date.now }) {
  for (const key of ['inspect', 'snapshot', 'scroll']) {
    if (typeof adapter?.[key] !== 'function') {
      throw new Error('INVALID_CAPTURE_ADAPTER');
    }
  }

  return {
    run(options = {}) {
      return runCapture(adapter, now, options);
    },
  };
}
