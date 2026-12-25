import { createCaptureTrace, captureRemainingMs } from './session-mosaico-capture-trace.mjs';
import { waitForCaptureReadiness } from './session-mosaico-capture-readiness.mjs';
import { bootstrapCaptureTarget } from './session-mosaico-capture-bootstrap.mjs';
import { connectPage } from './x3-cdp.mjs';
import { createCaptureCoordinator } from './session-mosaico-capture-coordinator.mjs';
import { createCaptureRouter } from './session-mosaico-capture-router.mjs';
import { createCdpCaptureAdapter } from './session-mosaico-capture-adapter.mjs';
import { createDomCaptureExecutor } from './session-mosaico-capture-executor.mjs';
import { getTargets, selectTarget } from './session-mosaico-domain.mjs';
import { captureKind } from './session-mosaico-capture-contract.mjs';
import { discoverXBearer, xCapturePageOperation } from './session-mosaico-capture-browser.mjs';
import { serializeCaptureParser } from './session-mosaico-capture-parser.mjs';

const numericId = /^\d{1,30}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function validCaptureParams(params) {
  return (
    params &&
    typeof params === 'object' &&
    !Array.isArray(params) &&
    Object.keys(params).length === 3 &&
    ['sessionId', 'accountId', 'sourceId'].every((key) => Object.hasOwn(params, key)) &&
    typeof params.sessionId === 'string' &&
    uuid.test(params.sessionId) &&
    typeof params.accountId === 'string' &&
    numericId.test(params.accountId) &&
    typeof params.sourceId === 'string' &&
    captureKind(params.sourceId) !== null
  );
}

export { sanitizeCaptureFilters } from './session-mosaico-capture-settings.mjs';

function validNumericId(value) {
  return typeof value === 'string' && numericId.test(value);
}

function normalizeCaptureAuthors(value) {
  if (!Array.isArray(value.tweets)) return {};

  const identities = new Map();

  for (const tweet of value.tweets.slice(0, 200)) {
    if (!validNumericId(tweet?.tweetId)) continue;
    if (!validNumericId(tweet.authorId)) continue;

    const authors = identities.get(tweet.tweetId) ?? new Set();
    authors.add(tweet.authorId);
    identities.set(tweet.tweetId, authors);
  }

  return {
    tweets: [...new Set(value.tweetIds)].map((tweetId) => {
      const authors = identities.get(tweetId);

      return authors?.size === 1
        ? { tweetId, authorId: authors.values().next().value }
        : { tweetId };
    }),
  };
}

function validCapturePage(value) {
  return (
    value?.code === 'OK' &&
    Array.isArray(value.tweetIds) &&
    value.tweetIds.length <= 200 &&
    value.tweetIds.every(validNumericId) &&
    validCaptureCursor(value.cursor) &&
    Number.isSafeInteger(value.scanned) &&
    value.scanned >= 0
  );
}

function validCaptureCursor(cursor) {
  return cursor === null || (typeof cursor === 'string' && cursor.length <= 4096);
}

export function cleanCapturePage(value, input) {
  if (validCapturePage(value))
    return {
      code: 'OK',
      tweetIds: [...new Set(value.tweetIds)],
      ...normalizeCaptureAuthors(value),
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

export function captureSourceUrl(sourceId) {
  if (sourceId === 'likes') {
    return 'https://x.com/i/history/likes';
  }

  if (sourceId === 'bookmarks') {
    return 'https://x.com/i/bookmarks';
  }

  if (typeof sourceId === 'string' && /^list:\d{1,30}$/.test(sourceId)) {
    return 'https://x.com/i/lists/' + sourceId.slice(5);
  }

  throw new Error('INVALID_REQUEST');
}

async function verifyCaptureIdentity({ cdp, signal, params }) {
  signal.throwIfAborted();

  const input = {
    action: 'identity',
    accountId: params.accountId,
  };

  const expression =
    '(' +
    xCapturePageOperation.toString() +
    ')(' +
    JSON.stringify(input) +
    ',(' +
    serializeCaptureParser() +
    '),(' +
    discoverXBearer.toString() +
    '))';

  const response = await cdp.send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });

  signal.throwIfAborted();

  const identity = cleanCapturePage(response?.result?.value, input);

  return {
    verified: identity.code === 'OK' && identity.accountId === params.accountId,
    accountId: identity.code === 'OK' ? identity.accountId : null,
  };
}

async function runDomCapture({
  input,
  signal,
  cdp,
  page,
  verifyIdentity,
  createAdapter,
  createExecutor,
  onAdapter,
  deadline,
  trace,
}) {
  signal.throwIfAborted();

  const remaining = captureRemainingMs(deadline, input.leaseUntil);

  if (remaining < 10000) {
    return {
      reason: 'LEASE_LOST',
      eligible: false,
      complete: false,
      matched: [],
    };
  }

  await trace.phase('network-enable', () => cdp.send('Network.enable', {}));

  const adapter = createAdapter({
    cdp,
    sourceId: input.sourceId,
    accountId: input.accountId,
    verifyIdentity: async () => (await verifyIdentity()).verified,
    settleMs: 1200,
  });

  onAdapter(adapter);

  await trace.phase('navigation', () =>
    page.goto(captureSourceUrl(input.sourceId), {
      waitUntil: 'domcontentloaded',
      timeout: Math.min(15000, captureRemainingMs(deadline, input.leaseUntil)),
    }),
  );

  signal.throwIfAborted();

  const readinessDeadline = Math.min(deadline - 5000, input.leaseUntil - 15000);

  const readiness = await trace.phase('readiness', () =>
    waitForCaptureReadiness({
      adapter,
      signal,
      deadline: readinessDeadline,
      timeoutMs: 15000,
      intervalMs: 400,
    }),
  );

  if (!readiness.ready) {
    return {
      reason: readiness.reason,
      eligible: false,
      complete: false,
      matched: [],
    };
  }

  signal.throwIfAborted();

  const captureRemaining = captureRemainingMs(deadline, input.leaseUntil);

  if (captureRemaining < 10000) {
    return {
      reason: 'LEASE_LOST',
      eligible: false,
      complete: false,
      matched: [],
    };
  }

  const executor = createExecutor({
    adapter,
  });

  return trace.phase('dom-execution', () =>
    executor.run({
      filters: input.filters,
      signal,
      leaseUntil: input.leaseUntil,
      budget: {
        maxPosts: 100,
        maxScrolls: 8,
        maxIdleRounds: 3,
        maxDurationMs: Math.min(45000, captureRemaining - 5000),
        scrollDistance: 1200,
      },
    }),
  );
}

export function createMosaicoCaptureDomain({
  daemon,
  registry,
  authorize,
  fetchTargets = getTargets,
  connect = connectPage,
  createAdapter = createCdpCaptureAdapter,
  createExecutor = createDomCaptureExecutor,
}) {
  if (
    !registry ||
    typeof authorize?.capture?.claim !== 'function' ||
    typeof authorize.capture.page !== 'function'
  ) {
    throw new Error('SERVICE_UNAVAILABLE');
  }

  const active = new Set();

  async function run(params, { signal: requestSignal } = {}) {
    if (!validCaptureParams(params)) {
      return { code: 'INVALID_REQUEST' };
    }

    const key = params.accountId + ':' + params.sourceId;

    if (active.has(key)) {
      return { code: 'CAPTURE_BUSY' };
    }

    active.add(key);

    try {
      requestSignal?.throwIfAborted();

      const tabId = await daemon.tabId(params.sessionId);

      return await daemon.run(params.sessionId, async (page, sessionSignal) => {
        const deadline = Date.now() + 85000;
        const trace = createCaptureTrace();
        const signals = [
          sessionSignal,
          requestSignal,
          AbortSignal.timeout(Math.max(1, deadline - Date.now())),
        ].filter(Boolean);

        const signal = AbortSignal.any(signals);

        signal.throwIfAborted();

        if (typeof page?.goto !== 'function') {
          return { code: 'PROVIDER_UNAVAILABLE' };
        }

        const bootstrapped = await trace.phase('bootstrap', () =>
          bootstrapCaptureTarget({
            page,
            tabId,
            fetchTargets,
            signal,
          }),
        );

        const target = bootstrapped ? selectTarget([bootstrapped], tabId) : null;

        if (!target) {
          return { code: 'ORIGIN_MISMATCH' };
        }

        const cdp = await trace.phase('cdp-connect', () =>
          connect(target, {
            connectTimeoutMs: 5000,
            commandTimeoutMs: 5000,
          }),
        );

        let adapter;

        const abortConnection = () => cdp.close();

        signal.addEventListener('abort', abortConnection, { once: true });

        try {
          const verifyIdentity = () => verifyCaptureIdentity({ cdp, signal, params });

          const dom = {
            run(input) {
              return runDomCapture({
                input,
                signal,
                cdp,
                page,
                verifyIdentity,
                createAdapter,
                createExecutor,
                onAdapter(value) {
                  adapter = value;
                },
                deadline,
                trace,
              });
            },
          };

          const router = createCaptureRouter({ dom });

          const coordinator = createCaptureCoordinator({
            capture: authorize.capture,
            router,
            verifyIdentity,
            trace,
          });

          return await trace.phase('coordinator', () =>
            coordinator.run(params, {
              signal,
            }),
          );
        } finally {
          adapter?.close();

          signal.removeEventListener('abort', abortConnection);

          cdp.close();
        }
      });
    } catch {
      return {
        code: requestSignal?.aborted ? 'ABORTED' : 'TRANSPORT_UNAVAILABLE',
      };
    } finally {
      active.delete(key);
    }
  }

  return { run };
}
