import {
  canonicalPostIdentity,
  classifyCaptureRoute,
  collectDomSnapshot,
} from './session-mosaico-capture-dom.mjs';

import { captureSelectors } from './session-mosaico-capture-selectors.mjs';

export function inspectCaptureDocument() {
  const allowed = ['https://x.com', 'https://twitter.com'];

  const labels = [
    ...document.querySelectorAll('[role="tab"][aria-selected="true"], a[aria-current="page"]'),
  ]
    .map((element) => element.textContent?.trim() ?? '')
    .filter((label) =>
      /^(likes|curtidas|liked posts|me gusta|bookmarks|salvos|itens salvos|favoritos)$/i.test(
        label,
      ),
    );

  const root = document.scrollingElement;

  return {
    allowedOrigin: allowed.includes(location.origin),
    pathname: location.pathname,
    selectedTab: labels.length === 1 ? labels[0] : '',
    ready: document.readyState === 'complete',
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

export function createCdpCaptureAdapter({
  cdp,
  sourceId,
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

  let blocked = false;
  let rateLimited = false;
  let closed = false;

  const unsubscribe = cdp.subscribe?.((method, params) => {
    if (method !== 'Network.responseReceived') {
      return;
    }

    try {
      const url = new URL(params.response.url);

      if (!['x.com', 'api.x.com', 'twitter.com', 'api.twitter.com'].includes(url.hostname)) {
        return;
      }

      const status = params.response.status;

      if (status === 429) {
        rateLimited = true;
      }

      if (status === 401 || status === 403) {
        blocked = true;
      }
    } catch {
      // Ignore malformed event metadata.
    }
  });

  function guard(context = {}) {
    if (closed) {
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

  function documentState(context) {
    return evaluate(`(${inspectCaptureDocument.toString()})()`, context);
  }

  async function inspect(context = {}) {
    const state = await documentState(context);

    const identityVerified =
      state.allowedOrigin &&
      !state.blocked &&
      !blocked &&
      !rateLimited &&
      (await verifyIdentity(context)) === true;

    guard(context);

    return {
      blocked: blocked || state.blocked,
      rateLimited,
      identityVerified,
      routeVerified: verifyCaptureRoute(state, sourceId, profilePath),
    };
  }

  async function snapshot(context = {}) {
    const state = await inspect(context);

    if (state.blocked || state.rateLimited || !state.identityVerified || !state.routeVerified) {
      throw new Error('CAPTURE_UNCONFIRMED');
    }

    const expression =
      `(${collectDomSnapshot.toString()})` +
      `((${canonicalPostIdentity.toString()}),` +
      `document,${JSON.stringify(captureSelectors)})`;

    const result = await evaluate(expression, context);

    if (!Array.isArray(result?.rows) || result.rows.length > 200) {
      throw new Error('INVALID_DOM_SNAPSHOT');
    }

    return result;
  }

  async function scroll({ distance, ...context } = {}) {
    if (!Number.isSafeInteger(distance) || distance < 100 || distance > 2500) {
      throw new Error('INVALID_SCROLL_DISTANCE');
    }

    const verified = await inspect(context);

    if (
      verified.blocked ||
      verified.rateLimited ||
      !verified.identityVerified ||
      !verified.routeVerified
    ) {
      throw new Error('CAPTURE_UNCONFIRMED');
    }

    const before = await documentState(context);

    if (before.viewportWidth < 100 || before.viewportHeight < 100) {
      throw new Error('INVALID_VIEWPORT');
    }

    await send(
      'Input.dispatchMouseEvent',
      {
        type: 'mouseWheel',
        x: Math.floor(before.viewportWidth * 0.48),
        y: Math.floor(before.viewportHeight * 0.65),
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

  function close() {
    if (closed) return;

    closed = true;

    unsubscribe?.();
  }

  return {
    inspect,
    snapshot,
    scroll,
    close,
  };
}
