import { resolveHistoryTab } from './session-mosaico-capture-history.mjs';
import { createTransportCoverage, isCaptureHost } from './session-mosaico-capture-coverage.mjs';
import {
  createDiscoveryReporter,
  describeCapturePath,
} from './session-mosaico-capture-discovery.mjs';
import { createReadinessReporter } from './session-mosaico-capture-diagnostics.mjs';
import { classifyTimelineContent } from './session-mosaico-capture-content.mjs';
import {
  canonicalPostIdentity,
  classifyCaptureRoute,
  serializeDomSnapshot,
} from './session-mosaico-capture-dom.mjs';

import { captureSelectors } from './session-mosaico-capture-selectors.mjs';

import { createAuthorObserver } from './session-mosaico-capture-author-observer.mjs';

export function inspectCaptureDocument(
  selectors = {
    article: 'article, [role="article"], [data-testid="tweet"]',
    main: '[data-testid="primaryColumn"], main, [role="main"]',
    permalink: 'a[href*="/status/"]',
    extension: '#x3-root',
  },
) {
  const allowed = ['https://x.com', 'https://twitter.com'];

  const selectedTab = resolveHistoryTab(document, location.origin);

  function inspectContent() {
    const main =
      document.querySelector('[data-testid="primaryColumn"]') ??
      document.querySelector(selectors.main);

    const articles = [...(main ?? document).querySelectorAll(selectors.article)].filter(
      (node) => !node.closest(selectors.extension),
    );

    const permalinkCount = articles.filter((article) =>
      article.querySelector(selectors.permalink),
    ).length;

    const loading = Boolean(main?.querySelector('[role="progressbar"], [aria-busy="true"]'));

    const emptyText = [...(main?.querySelectorAll('[data-testid="emptyState"]') ?? [])].map(
      (node) => node.textContent?.trim() ?? '',
    );

    const explicitEmpty = emptyText.some((text) =>
      /^(?:you haven.t liked any posts yet|save posts for later|you haven.t added any bookmarks yet|nenhum post curtido|nenhum item salvo)/i.test(
        text,
      ),
    );

    return {
      main,
      articles,
      permalinkCount,
      loading,
      explicitEmpty,
    };
  }

  function inspectScroll(main, articles) {
    let root = document.scrollingElement;
    let candidate = articles[0] ?? main;

    while (candidate && candidate !== document.body) {
      const style = getComputedStyle(candidate);

      if (
        /auto|scroll/.test(style.overflowY) &&
        candidate.scrollHeight > candidate.clientHeight + 8
      ) {
        root = candidate;
        break;
      }

      candidate = candidate.parentElement;
    }

    const bounds = root?.getBoundingClientRect();

    const scrollX =
      root === document.scrollingElement
        ? innerWidth * 0.48
        : Math.max(1, Math.min(innerWidth - 1, (bounds?.left ?? 0) + (bounds?.width ?? 0) / 2));

    const scrollY =
      root === document.scrollingElement
        ? innerHeight * 0.65
        : Math.max(1, Math.min(innerHeight - 1, (bounds?.top ?? 0) + (bounds?.height ?? 0) / 2));

    return { root, scrollX, scrollY };
  }

  const { main, articles, permalinkCount, loading, explicitEmpty } = inspectContent();

  const { root, scrollX, scrollY } = inspectScroll(main, articles);

  return {
    articleCount: articles.length,
    permalinkCount,
    loading,
    explicitEmpty,
    scrollX: Math.floor(scrollX),
    scrollY: Math.floor(scrollY),
    allowedOrigin: allowed.includes(location.origin),
    pathname: location.pathname,
    selectedTab,
    ready: document.readyState === 'interactive' || document.readyState === 'complete',
    blocked: Boolean(
      document.querySelector('input[type="password"], a[href="/login"]') ||
      /^\/(?:login|i\/flow\/login|account\/access)/.test(location.pathname),
    ),
    scrollTop: root?.scrollTop ?? 0,
    scrollHeight: root?.scrollHeight ?? 0,
    viewportWidth: innerWidth,
    viewportHeight: innerHeight,
  };
}

export function verifyCaptureRoute(state, sourceId, profilePath) {
  if (!state?.allowedOrigin || !state.ready) {
    return false;
  }

  const route = classifyCaptureRoute(state.pathname, state.selectedTab);

  if (sourceId === 'likes') {
    if (route.kind === 'likes' && route.confirmed) {
      return true;
    }

    return Boolean(
      route.kind === 'profile-likes' &&
      typeof profilePath === 'string' &&
      /^\/[a-z0-9_]{1,15}$/i.test(profilePath) &&
      state.pathname.toLowerCase().replace(/\/$/, '') === `${profilePath.toLowerCase()}/likes`,
    );
  }

  if (sourceId === 'bookmarks') {
    return route.kind === 'bookmarks' && route.confirmed;
  }

  if (/^list:\d{1,30}$/.test(sourceId)) {
    return route.kind === 'list' && route.confirmed && route.listId === sourceId.slice(5);
  }

  return false;
}

function createCaptureTransport({ cdp, now, isClosed }) {
  function guard(context = {}) {
    if (isClosed()) {
      throw new Error('ADAPTER_CLOSED');
    }

    context.signal?.throwIfAborted();

    if (Number.isFinite(context.deadline) && now() >= context.deadline) {
      throw new Error('TIME_LIMIT');
    }
  }

  async function send(method, params, context) {
    guard(context);

    const result = await cdp.send(method, params);

    guard(context);

    return result;
  }

  async function evaluate(expression, context) {
    const result = await send(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: false,
      },
      context,
    );

    if (result?.exceptionDetails || result?.result?.value === undefined) {
      throw new Error('INVALID_BROWSER_RESPONSE');
    }

    return result.result.value;
  }

  return { guard, send, evaluate };
}

function subscribeCaptureNetwork({ cdp, state, authorObserver, coverage }) {
  const unsubscribe = cdp.subscribe?.((method, params) => {
    if (state.closed) return;

    coverage.observe(method, params);

    if (method === 'Network.loadingFailed') {
      authorObserver.discard(params);
      return;
    }

    if (method === 'Network.loadingFinished') {
      authorObserver.finish(params);
      return;
    }

    if (method !== 'Network.responseReceived') {
      return;
    }

    try {
      const url = new URL(params.response.url);

      if (!isCaptureHost(url.hostname)) {
        return;
      }

      const status = params.response.status;

      authorObserver.observe(params, url);

      if (status === 429) {
        state.rateLimited = true;
      }

      if (status === 401 || status === 403) {
        state.blocked = true;
      }
    } catch {
      // Ignore malformed event metadata.
    }
  });

  return unsubscribe;
}

function requireVerifiedCapture(state) {
  if (state.blocked || state.rateLimited || !state.identityVerified || !state.routeVerified) {
    throw new Error('CAPTURE_UNCONFIRMED');
  }
}

function createCaptureOperations({
  state,
  sourceId,
  profilePath,
  verifyIdentity,
  settleMs,
  transport,
  authorObserver,
}) {
  const { guard, send, evaluate } = transport;
  const reportRoute = createDiscoveryReporter('capture-route');

  function documentState(context) {
    return evaluate(serializeCaptureDocument(captureSelectors), context);
  }

  const reportReadiness = createReadinessReporter(sourceId);

  async function inspect(context = {}) {
    const document = await documentState(context);

    reportRoute({
      sourceKind: sourceId.startsWith('list:') ? 'list' : sourceId,
      route: describeCapturePath(document.pathname),
      classifiedKind: classifyCaptureRoute(document.pathname, document.selectedTab).kind,
      allowedOrigin: document.allowedOrigin === true,
      documentReady: document.ready === true,
      routeVerified: verifyCaptureRoute(document, sourceId, profilePath),
    });

    const identityVerified =
      document.allowedOrigin &&
      !document.blocked &&
      !state.blocked &&
      !state.rateLimited &&
      (await verifyIdentity(context)) === true;

    guard(context);

    const observed = {
      blocked: state.blocked || document.blocked,
      rateLimited: state.rateLimited,
      identityVerified,
      routeVerified: verifyCaptureRoute(document, sourceId, profilePath),
      contentState: classifyTimelineContent(document),
    };

    reportReadiness(document, observed);

    return observed;
  }

  async function snapshot(context = {}) {
    const verified = await inspect(context);

    requireVerifiedCapture(verified);

    const expression =
      `(${serializeDomSnapshot()})` +
      `((${canonicalPostIdentity.toString()}),` +
      `document,${JSON.stringify(captureSelectors)})`;

    const result = await evaluate(expression, context);

    if (!Array.isArray(result?.rows) || result.rows.length > 200) {
      throw new Error('INVALID_DOM_SNAPSHOT');
    }

    guard(context);

    return {
      ...result,
      rows: result.rows.map(authorObserver.enrich),
    };
  }

  async function scroll({ distance, ...context } = {}) {
    if (!Number.isSafeInteger(distance) || distance < 100 || distance > 2500) {
      throw new Error('INVALID_SCROLL_DISTANCE');
    }

    const verified = await inspect(context);

    requireVerifiedCapture(verified);

    const before = await documentState(context);

    if (before.viewportWidth < 100 || before.viewportHeight < 100) {
      throw new Error('INVALID_VIEWPORT');
    }

    await send(
      'Input.dispatchMouseEvent',
      {
        type: 'mouseWheel',
        x: before.scrollX,
        y: before.scrollY,
        deltaX: 0,
        deltaY: distance,
      },
      context,
    );

    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }

    guard(context);

    const after = await documentState(context);

    return {
      moved: after.scrollTop !== before.scrollTop,
      before: before.scrollTop,
      after: after.scrollTop,
    };
  }

  return {
    inspect,
    snapshot,
    scroll,
    finalizeAuthors: authorObserver.finalize,
    semanticEvidence: authorObserver.semanticEvidence,
  };
}

export function createCdpCaptureAdapter({
  cdp,
  sourceId,
  accountId,
  verifyIdentity,
  profilePath,
  now = Date.now,
  settleMs = 1200,
}) {
  if (
    typeof cdp?.send !== 'function' ||
    typeof verifyIdentity !== 'function' ||
    !/^(likes|bookmarks|list:\d{1,30})$/.test(sourceId) ||
    !Number.isSafeInteger(settleMs) ||
    settleMs < 0 ||
    settleMs > 5000
  ) {
    throw new Error('INVALID_CAPTURE_ADAPTER');
  }

  const state = {
    blocked: false,
    rateLimited: false,
    closed: false,
  };

  const authorObserver = createAuthorObserver({
    cdp,
    sourceId,
    accountId,
    isActive: () => !state.closed && !state.blocked && !state.rateLimited,
  });

  const coverage = createTransportCoverage();

  const unsubscribe = subscribeCaptureNetwork({
    cdp,
    state,
    authorObserver,
    coverage,
  });

  const transport = createCaptureTransport({
    cdp,
    now,
    isClosed: () => state.closed,
  });

  const operations = createCaptureOperations({
    state,
    sourceId,
    profilePath,
    verifyIdentity,
    settleMs,
    transport,
    authorObserver,
  });

  function close() {
    if (state.closed) return;

    state.closed = true;

    try {
      console.log(
        JSON.stringify({
          service: 'prisma-capture-discovery',
          event: 'transport-coverage',
          sourceKind: sourceId.startsWith('list:') ? 'list' : sourceId,
          ...coverage.snapshot(),
        }),
      );
    } catch {
      // Diagnostic output must not prevent cleanup.
    }

    authorObserver.close();

    unsubscribe?.();
  }

  return {
    ...operations,
    close,
  };
}

export function serializeCaptureDocumentExpression() {
  return `((resolveHistoryTab) => (${inspectCaptureDocument.toString()}))(${resolveHistoryTab.toString()})(selectors)`;
}

export function serializeCaptureDocument(selectors) {
  return `((selectors) => ${serializeCaptureDocumentExpression()})(${JSON.stringify(selectors)})`;
}
