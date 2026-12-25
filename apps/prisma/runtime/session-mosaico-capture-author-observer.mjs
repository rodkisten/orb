import {
  createDiscoveryReporter,
  describeNetworkResponse,
} from './session-mosaico-capture-discovery.mjs';
import { matchesAuthorScope } from './session-mosaico-capture-author-scope.mjs';
import { createAuthorIdentityCache } from './session-mosaico-capture-author-cache.mjs';
import {
  parseCaptureTimeline,
  parseCaptureSemanticEvidence,
} from './session-mosaico-capture-parser.mjs';

const operations = {
  likes: new Set(['Likes']),
  bookmarks: new Set(['Bookmarks']),
  list: new Set(['ListLatestTweetsTimeline']),
};

const allowedHosts = new Set([
  'x.com',
  'www.x.com',
  'twitter.com',
  'www.twitter.com',
  'api.x.com',
  'api.twitter.com',
]);

function responseOperation(url) {
  if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname)) {
    return null;
  }

  const match = url.pathname.match(/^(?:[/]i[/]api)?[/]graphql[/][^/]+[/]([^/]+)$/);

  return match?.[1] ?? null;
}

function parseResponse(response, kind, state) {
  if (
    response?.base64Encoded ||
    typeof response?.body !== 'string' ||
    response.body.length > 2000000
  ) {
    return null;
  }

  const payload = JSON.parse(response.body);

  if (payload?.errors?.length || !payload?.data) return null;

  const parsed = parseCaptureTimeline(payload?.data, kind);

  recordSemanticResponse(state, payload.data, kind);

  if (parsed.authorEvidenceIncomplete) {
    return null;
  }

  return [
    ...(parsed.tweets ?? []),
    ...(parsed.authorConflicts ?? []).map((tweetId) => ({
      tweetId,
      authorConflict: true,
    })),
  ];
}

function createObservationState(options) {
  return {
    reportDiscovery: createDiscoveryReporter('network-response'),
    ...options,
    kind: options.sourceId.startsWith('list:') ? 'list' : options.sourceId,
    cache: createAuthorIdentityCache(),
    semantic: [],
    semanticIncomplete: false,
    semanticResponses: 0,
    semanticRejected: 0,
    responses: new Map(),
    reads: new Set(),
    closed: false,
    sealed: false,
    incomplete: false,
  };
}

function observationActive(state) {
  return !state.closed && !state.sealed && state.isActive();
}

function observeResponse(state, params, url) {
  if (!observationActive(state)) return;

  const operation = responseOperation(url);
  reportNetworkDiscovery(state, params, url, operation);

  if (
    !matchesAuthorScope({
      url,
      operation,
      sourceId: state.sourceId,
      accountId: state.accountId,
    })
  ) {
    return;
  }

  if (!operations[state.kind]?.has(operation)) {
    return;
  }

  if (
    params.response.status !== 200 ||
    typeof params.requestId !== 'string' ||
    state.responses.size >= 32
  ) {
    state.incomplete = true;
    return;
  }

  state.responses.set(params.requestId, state.kind);
}

function applyAuthorEvidence(state, tweets) {
  for (const tweet of tweets) {
    if (tweet.authorConflict === true) {
      state.cache.invalidate(tweet.tweetId);
    } else {
      state.cache.observe(tweet.tweetId, tweet.authorId);
    }
  }
}

async function readResponse(state, requestId, kind) {
  try {
    const response = await state.cdp.send('Network.getResponseBody', { requestId });

    if (!observationActive(state)) return;

    const tweets = parseResponse(response, kind, state);

    if (tweets === null) {
      state.incomplete = true;
      return;
    }

    applyAuthorEvidence(state, tweets);
  } catch {
    state.incomplete = true;
  }
}

function finishResponse(state, params) {
  const kind = state.responses.get(params.requestId);

  state.responses.delete(params.requestId);

  if (!observationActive(state) || !kind) return;

  if (state.reads.size >= 4) {
    state.incomplete = true;
    return;
  }

  const task = readResponse(state, params.requestId, kind);

  state.reads.add(task);

  void task.finally(() => state.reads.delete(task));
}

function discardResponse(state, params) {
  if (state.responses.delete(params.requestId)) {
    state.incomplete = true;
  }
}

function omitAuthorIdentity(row) {
  const { authorId: _authorId, authorConflict: _authorConflict, ...post } = row;

  return post;
}

function finalizeObservation(state, rows) {
  const incomplete =
    state.incomplete ||
    state.cache.hasSaturated() ||
    state.closed ||
    !state.isActive() ||
    state.responses.size > 0 ||
    state.reads.size > 0;

  state.sealed = true;
  state.responses.clear();

  if (incomplete) {
    state.incomplete = true;
    state.cache.clear();
    return rows.map(omitAuthorIdentity);
  }

  return state.cache.reconcile(rows);
}

function closeObservation(state) {
  state.semantic.length = 0;
  state.closed = true;
  state.responses.clear();
  state.cache.clear();
}

export function createAuthorObserver(options) {
  const state = createObservationState(options);

  return {
    observe: (params, url) => observeResponse(state, params, url),
    finish: (params) => finishResponse(state, params),
    discard: (params) => discardResponse(state, params),
    enrich: (row) =>
      state.incomplete || state.closed || state.cache.hasSaturated()
        ? omitAuthorIdentity(row)
        : state.cache.enrich(row),
    finalize: (rows) => finalizeObservation(state, rows),
    semanticEvidence: () => collectSemanticEvidence(state),
    close: () => closeObservation(state),
  };
}

function recordSemanticResponse(state, data, kind) {
  if (state.semanticIncomplete) return;

  try {
    const rows = parseCaptureSemanticEvidence(data, kind);

    if (!rows || state.semantic.length + rows.length > 2000) {
      state.semanticIncomplete = true;
      state.semanticRejected++;
      state.semantic.length = 0;
      return;
    }

    const observedAt = Date.now();

    for (const row of rows) {
      state.semantic.push({
        ...row,
        observedAt,
      });
    }

    state.semanticResponses++;
  } catch {
    state.semanticIncomplete = true;
    state.semanticRejected++;
    state.semantic.length = 0;
  }
}

function collectSemanticEvidence(state) {
  const incomplete =
    state.semanticIncomplete ||
    state.incomplete ||
    state.closed ||
    !state.isActive() ||
    state.responses.size > 0 ||
    state.reads.size > 0;

  const rows = incomplete ? [] : state.semantic.slice();

  return {
    rows,
    metrics: {
      responses: state.semanticResponses,
      rejected: state.semanticRejected,
      observations: rows.length,
      incomplete,
    },
  };
}

function reportNetworkDiscovery(state, params, url, operation) {
  const description = describeNetworkResponse(url, params.response.status);

  if (!description) return;

  const operationKnown = operations[state.kind]?.has(operation) === true;

  const scopeMatched = matchesAuthorScope({
    url,
    operation,
    sourceId: state.sourceId,
    accountId: state.accountId,
  });

  state.reportDiscovery({
    sourceKind: state.kind,
    ...description,
    operationKnown,
    scopeMatched,
  });
}
