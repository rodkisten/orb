import { randomUUID } from 'node:crypto';
import { createConnection } from 'node:net';

import {
  createFrameReader,
  encodeFrame,
  MAX_REQUEST_BYTES,
  MAX_RESPONSE_BYTES,
  PROTOCOL_VERSION,
  ProtocolError,
  validateRequest,
} from './session-protocol.mjs';

function exchange(path, request, timeoutMs) {
  const frame = encodeFrame(request, MAX_REQUEST_BYTES);

  return new Promise((resolve, reject) => {
    const reader = createFrameReader(MAX_RESPONSE_BYTES);

    const client = createConnection(path);

    let settled = false;

    function finish(error, value) {
      if (settled) return;

      settled = true;
      clearTimeout(timer);
      client.destroy();

      if (error) reject(error);
      else resolve(value);
    }

    const timer = setTimeout(() => {
      finish(new ProtocolError('TIMEOUT', 'Session request timed out'));
    }, timeoutMs);

    client.once('connect', () => {
      client.write(frame);
    });

    client.once('error', finish);

    client.once('close', () => {
      finish(new ProtocolError('DISCONNECTED', 'Session service disconnected'));
    });

    client.on('data', (chunk) => {
      try {
        const response = reader.push(chunk);

        if (response === null) return;

        if (
          response.version !== PROTOCOL_VERSION ||
          response.id !== request.id ||
          typeof response.ok !== 'boolean'
        ) {
          throw new ProtocolError('INVALID_RESPONSE', 'Invalid response envelope');
        }

        if (!response.ok) {
          throw new ProtocolError(
            response.error?.code ?? 'REMOTE_ERROR',
            response.error?.message ?? 'Remote operation failed',
          );
        }

        finish(null, response.result);
      } catch (error) {
        finish(error);
      }
    });
  });
}

export function createSessionClient({ path, timeoutMs = 30000, captureTimeoutMs = 120000 }) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120000) {
    throw new Error('Invalid client timeout');
  }

  if (
    !Number.isSafeInteger(captureTimeoutMs) ||
    captureTimeoutMs < timeoutMs ||
    captureTimeoutMs > 120000
  ) {
    throw new Error('Invalid capture timeout');
  }

  function request(operation, params = {}) {
    const input = validateRequest({
      version: PROTOCOL_VERSION,
      id: randomUUID(),
      operation,
      params,
    });

    const deadline = operation === 'mosaico.capture.run' ? captureTimeoutMs : timeoutMs;

    return exchange(path, input, deadline);
  }

  return {
    request,

    snapshot: (sessionId) => request('session.snapshot', { sessionId }),

    history: (sessionId, index = 0) => request('session.history', { sessionId, index }),

    diff: (sessionId, from, to) => request('session.diff', { sessionId, from, to }),

    memoryHealth: () => request('session.memory.health'),

    health: () => request('health'),

    create: () => request('session.create'),

    list: () => request('session.list'),

    status: (sessionId) => request('session.status', { sessionId }),

    run: (sessionId, action) =>
      request('session.run', {
        ...action,
        sessionId,
      }),

    close: (sessionId) => request('session.close', { sessionId }),

    pause: (sessionId) => request('session.pause', { sessionId }),
    resume: (sessionId) => request('session.resume', { sessionId }),
    takeover: (sessionId) => request('session.takeover', { sessionId }),
  };
}
