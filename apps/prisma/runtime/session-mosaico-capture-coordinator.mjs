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

function extractTweets(matched) {
  if (
    !Array.isArray(matched) ||
    matched.length > 200 ||
    matched.some((post) => !validId(post?.id))
  ) {
    throw new Error('INVALID_PROVIDER_RESULT');
  }

  const identities = new Map();
  const authorConflicts = new Set();

  for (const post of matched) {
    const authors = identities.get(post.id) ?? new Set();

    if (post.authorConflict === true) {
      authorConflicts.add(post.id);
    }

    if (validId(post.authorId)) {
      authors.add(post.authorId);
    }

    identities.set(post.id, authors);
  }

  return [...identities].map(([tweetId, authors]) =>
    authors.size === 1 && !authorConflicts.has(tweetId)
      ? { tweetId, authorId: authors.values().next().value }
      : { tweetId },
  );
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

function verifiedIdentity(identity, job) {
  return identity?.verified === true && identity.accountId === job.accountId;
}

async function acquireCapture({ job, signal, capture, verifyIdentity, stopReason }) {
  const initialStop = stopReason();

  if (initialStop) {
    return { code: initialStop };
  }

  const identity = await verifyIdentity({
    ...job,
    signal,
  });

  if (!verifiedIdentity(identity, job)) {
    return { code: 'ACCOUNT_UNCONFIRMED' };
  }

  const stopped = stopReason();

  if (stopped) {
    return { code: stopped };
  }

  const acquired = await capture.claim(job);

  if (acquired?.code !== 'OK') {
    return { code: safeCode(acquired?.code) };
  }

  if (!validateClaim(acquired)) {
    return { code: 'INVALID_RESPONSE' };
  }

  return {
    code: 'OK',
    claim: acquired,
  };
}

async function executeCapture({ job, claim, router, signal, stopReason }) {
  const filters = sanitizeCaptureFilters(claim.filters_json);

  const before = stopReason();

  if (before) {
    return { code: before };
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

  const after = stopReason();

  if (after) {
    return { code: after };
  }

  if (result?.eligible !== true) {
    return {
      code: safeCode(result?.reason),
      until: result?.until,
    };
  }

  if (!['dom', 'authorized'].includes(result.strategy)) {
    return { code: 'INVALID_PROVIDER_RESULT' };
  }

  return {
    code: 'OK',
    result,
    tweets: extractTweets(result.matched),
    cursor: selectCursor(result, claim.cursor),
  };
}

function validPersistence(saved, count) {
  return (
    Number.isSafeInteger(saved.recorded) &&
    saved.recorded >= 0 &&
    saved.recorded <= count &&
    Number.isSafeInteger(saved.newDeliveries) &&
    saved.newDeliveries >= 0 &&
    saved.newDeliveries <= saved.recorded
  );
}

async function persistCapture({
  job,
  claim,
  execution,
  capture,
  signal,
  verifyIdentity,
  stopReason,
  onPersistenceStarted,
}) {
  const { tweets, cursor } = execution;

  const identity = await verifyIdentity({
    ...job,
    signal,
  });

  if (!verifiedIdentity(identity, job)) {
    return { code: 'ACCOUNT_UNCONFIRMED' };
  }

  const stopped = stopReason();

  if (stopped) {
    return { code: stopped };
  }

  onPersistenceStarted();

  const saved = await capture.page({
    accountId: job.accountId,
    sourceId: job.sourceId,
    leaseToken: claim.leaseToken,
    cursor,
    ...(capture.supportsAuthorIdentity === true
      ? { tweets }
      : { tweetIds: tweets.map((tweet) => tweet.tweetId) }),
  });

  if (saved?.code !== 'OK') {
    return { code: safeCode(saved?.code) };
  }

  if (!validPersistence(saved, tweets.length)) {
    return { code: 'PERSISTENCE_UNCERTAIN' };
  }

  return { code: 'OK', saved };
}

function captureSuccess(execution, persistence, claim) {
  const { result, tweets, cursor } = execution;
  const { saved } = persistence;
  const tweetIds = tweets.map((tweet) => tweet.tweetId);

  return {
    code: 'OK',
    strategy: result.strategy,
    recorded: saved.recorded,
    newDeliveries: saved.newDeliveries,
    scanned: Number.isSafeInteger(result.scanned) ? Math.max(0, result.scanned) : tweetIds.length,
    hasNextPage: cursor !== null,
    complete: result.strategy === 'authorized' && result.complete === true,
    checkpointAdvanced: cursor !== claim.cursor,
  };
}

async function releaseCaptureLease({
  claim,
  persistenceStarted,
  capture,
  now,
  job,
  releaseReason,
  releaseUntil,
}) {
  try {
    if (
      claim &&
      !persistenceStarted &&
      now() < claim.lease_until &&
      typeof capture.release === 'function'
    ) {
      const supported = new Set([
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

      const reason = supported.has(releaseReason) ? releaseReason : 'TRANSPORT_UNAVAILABLE';

      await capture.release({
        accountId: job.accountId,
        sourceId: job.sourceId,
        leaseToken: claim.leaseToken,
        reason,
        ...(releaseUntil === undefined ? {} : { until: releaseUntil }),
      });
    }
  } catch {
    // The lease remains fenced by its expiration.
    // Cleanup must not mask the original outcome.
  }
}

async function runCaptureJob({
  job,
  signal,
  capture,
  router,
  verifyIdentity,
  now,
  active,
  key,
  trace,
}) {
  let claim;
  let persistenceStarted = false;
  let releaseReason = 'TRANSPORT_UNAVAILABLE';
  let releaseUntil;

  function fail(code, until) {
    releaseReason = safeCode(code);

    if (releaseReason === 'RATE_LIMITED' && Number.isSafeInteger(until) && until > now()) {
      releaseUntil = until;
    }

    return failure(code);
  }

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
    const acquired = await trace.phase('acquire', () =>
      acquireCapture({
        job,
        signal,
        capture,
        verifyIdentity,
        stopReason,
      }),
    );

    if (acquired.code !== 'OK') {
      return fail(acquired.code);
    }

    claim = acquired.claim;

    const execution = await trace.phase('execute', () =>
      executeCapture({
        job,
        claim,
        router,
        signal,
        stopReason,
      }),
    );

    if (execution.code !== 'OK') {
      return fail(execution.code, execution.until);
    }

    const persistence = await trace.phase('persist', () =>
      persistCapture({
        job,
        claim,
        execution,
        capture,
        signal,
        verifyIdentity,
        stopReason,
        onPersistenceStarted() {
          persistenceStarted = true;
        },
      }),
    );

    if (persistence.code === 'PERSISTENCE_UNCERTAIN') {
      return { code: 'PERSISTENCE_UNCERTAIN' };
    }

    if (persistence.code !== 'OK') {
      return fail(persistence.code);
    }

    return captureSuccess(execution, persistence, claim);
  } catch (error) {
    if (persistenceStarted) {
      return { code: 'PERSISTENCE_UNCERTAIN' };
    }

    return fail(stopReason() ?? error?.message);
  } finally {
    try {
      await trace.phase('release', () =>
        releaseCaptureLease({
          claim,
          persistenceStarted,
          capture,
          now,
          job,
          releaseReason,
          releaseUntil,
        }),
      );
    } finally {
      active.delete(key);
    }
  }
}

export function createCaptureCoordinator({
  capture,
  router,
  verifyIdentity,
  now = Date.now,
  trace = { phase: (_name, operation) => operation() },
} = {}) {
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

    return runCaptureJob({
      job,
      signal,
      capture,
      router,
      verifyIdentity,
      now,
      active,
      key,
      trace,
    });
  }

  return { run };
}
