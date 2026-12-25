export const PROTOCOL_VERSION = 1;
export const MAX_REQUEST_BYTES = 32 * 1024;
export const MAX_RESPONSE_BYTES = 256 * 1024;

const operations = new Set([
  'health',
  'session.create',
  'session.list',
  'session.status',
  'session.run',
  'session.batch',
  'session.close',
  'session.takeover',
  'session.pause',
  'session.resume',
  'session.snapshot',
  'session.history',
  'session.diff',
  'network.start',
  'network.stop',
  'network.status',
  'network.list',
  'network.get',
  'network.clear',
  'network.contracts.summary',
  'network.contracts.page',
  'network.contracts.history',
  'network.contracts.diff',
  'session.memory.health',
  'mosaico.list.identity',
  'mosaico.list.inspect',
  'mosaico.list.add',
  'mosaico.capture.run',
]);

const actions = new Set(['navigate', 'snapshot', 'click', 'fill', 'activate', 'scroll']);

export class ProtocolError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function invalid(message) {
  throw new ProtocolError('INVALID_REQUEST', message);
}

function record(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function string(value, max) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function validateSemanticReference(params) {
  if (params.ref === undefined) {
    if (params.token !== undefined) {
      invalid('Unexpected snapshot token');
    }

    return;
  }

  if (
    !['click', 'fill'].includes(params.action) ||
    typeof params.ref !== 'string' ||
    !/^e[1-9][0-9]{0,2}$/.test(params.ref) ||
    !validUuid(params.token) ||
    params.selector !== undefined
  ) {
    invalid('Invalid semantic reference');
  }
}

function validateNavigation(params) {
  if (!string(params.url, 4096)) {
    invalid('Invalid URL');
  }

  let url;

  try {
    url = new URL(params.url);
  } catch {
    invalid('Invalid URL');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    invalid('Unsupported URL');
  }
}

function validateTarget(params) {
  if (params.ref === undefined && !string(params.selector, 512)) {
    invalid('Invalid selector');
  }
}

function validateFill(params) {
  if (typeof params.value !== 'string' || params.value.length > 8192) {
    invalid('Invalid input value');
  }
}

function validateAction(params) {
  if (!actions.has(params.action)) {
    invalid('Unsupported action');
  }

  validateSemanticReference(params);

  switch (params.action) {
    case 'navigate':
      validateNavigation(params);
      break;

    case 'scroll':
      if (!Number.isInteger(params.deltaY) || Math.abs(params.deltaY) > 4096) {
        invalid('Invalid scroll delta');
      }
      break;

    case 'click':
      validateTarget(params);
      break;

    case 'fill':
      validateTarget(params);
      validateFill(params);
      break;

    case 'wait':
      if (!Number.isInteger(params.ms) || params.ms < 0 || params.ms > 10000) {
        invalid('Invalid wait duration');
      }
      break;
  }
}

const batchActions = new Set(['navigate', 'wait', 'scroll', 'activate', 'snapshot']);

function validateBatch(params) {
  if (!Array.isArray(params.steps) || params.steps.length < 1 || params.steps.length > 32) {
    invalid('Invalid batch');
  }

  for (const step of params.steps) {
    if (!record(step) || !batchActions.has(step.action)) {
      invalid('Unsupported batch action');
    }

    switch (step.action) {
      case 'navigate':
        validateNavigation(step);
        break;
      case 'wait':
        if (!Number.isInteger(step.ms) || step.ms < 0 || step.ms > 10000) {
          invalid('Invalid wait duration');
        }
        break;
      case 'scroll':
        if (!Number.isInteger(step.deltaY) || Math.abs(step.deltaY) > 4096) {
          invalid('Invalid scroll delta');
        }
        break;
    }
  }
}

function validUuid(value) {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
  );
}

function validateMemoryParams(operation, params) {
  if (
    operation === 'session.history' ||
    ['network.contracts.page', 'network.contracts.history'].includes(operation)
  ) {
    const index = params.index ?? 0;

    if (!Number.isSafeInteger(index) || index < 0 || index > 9999) {
      invalid('Invalid history index');
    }
  }

  if (['network.contracts.history', 'network.contracts.diff'].includes(operation)) {
    if (
      typeof params.operation !== 'string' ||
      !/^[A-Za-z_]\w{0,99}$/.test(params.operation) ||
      !['GET', 'POST'].includes(params.method ?? 'GET')
    )
      invalid('Invalid contract identity');
    if (
      operation === 'network.contracts.diff' &&
      [params.from, params.to].some(
        (value) => typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value),
      )
    )
      invalid('Invalid contract fingerprint');
  }

  if (operation === 'session.diff') {
    for (const value of [params.from, params.to]) {
      if (!Number.isSafeInteger(value) || value < 1) {
        invalid('Invalid snapshot version');
      }
    }
  }
}

export function validateRequest(request) {
  if (
    !record(request) ||
    request.version !== PROTOCOL_VERSION ||
    !string(request.id, 128) ||
    !operations.has(request.operation)
  ) {
    invalid('Invalid protocol envelope');
  }

  const params = request.params ?? {};

  if (!record(params)) {
    invalid('Invalid parameters');
  }

  if (
    [
      'session.status',
      'session.run',
      'session.batch',
      'session.close',
      'session.takeover',
      'session.pause',
      'session.resume',
      'session.snapshot',
      'session.history',
      'session.diff',
    ].includes(request.operation) &&
    !validUuid(params.sessionId)
  ) {
    invalid('Invalid session identity');
  }

  if (request.operation === 'session.run') {
    validateAction(params);
  }

  if (request.operation === 'session.batch') {
    validateBatch(params);
  }

  // Captures are addressed by session (preferred) or by a raw tab id. A session
  // id must be a well-formed UUID; tab ids are opaque Chrome identifiers.
  if (request.operation === 'network.start') {
    const hasSession = params.sessionId !== undefined;
    const hasTab = params.tabId !== undefined;
    if (hasSession === hasTab) invalid('Provide exactly one of sessionId or tabId');
    if (hasSession && !validUuid(params.sessionId)) invalid('Invalid session identity');
    if (hasTab && (typeof params.tabId !== 'string' || !/^[\w-]{1,128}$/.test(params.tabId)))
      invalid('Invalid tab identity');
  }

  if (request.operation === 'mosaico.capture.run') {
    if (
      Object.keys(params).length !== 3 ||
      !validUuid(params.sessionId) ||
      typeof params.accountId !== 'string' ||
      !/^\d{1,30}$/.test(params.accountId) ||
      typeof params.sourceId !== 'string' ||
      !/^(likes|bookmarks|list:\d{1,30})$/.test(params.sourceId)
    ) {
      invalid('Invalid capture source identity');
    }
  }

  validateMemoryParams(request.operation, params);

  return {
    version: PROTOCOL_VERSION,
    id: request.id,
    operation: request.operation,
    params,
  };
}

export function encodeFrame(value, maxBytes = MAX_RESPONSE_BYTES) {
  const frame = JSON.stringify(value) + '\n';

  if (Buffer.byteLength(frame) > maxBytes) {
    throw new ProtocolError('FRAME_TOO_LARGE', 'Frame exceeds protocol limit');
  }

  return frame;
}

export function createFrameReader(maxBytes) {
  let buffer = Buffer.alloc(0);

  return {
    push(chunk) {
      const next = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);

      if (buffer.length + next.length > maxBytes) {
        throw new ProtocolError('FRAME_TOO_LARGE', 'Frame exceeds protocol limit');
      }

      buffer = Buffer.concat([buffer, next]);

      const end = buffer.indexOf(10);

      if (end === -1) {
        return null;
      }

      if (end !== buffer.length - 1) {
        invalid('Expected one request per connection');
      }

      try {
        return JSON.parse(buffer.subarray(0, end).toString('utf8'));
      } catch {
        invalid('Malformed JSON');
      }
    },
  };
}

export function success(id, result) {
  return {
    version: PROTOCOL_VERSION,
    id,
    ok: true,
    result: result ?? null,
  };
}

export function failure(id, error) {
  return {
    version: PROTOCOL_VERSION,
    id,
    ok: false,
    error: {
      code: error instanceof ProtocolError ? error.code : 'OPERATION_FAILED',
      message: error instanceof ProtocolError ? error.message : 'Session operation failed',
    },
  };
}
