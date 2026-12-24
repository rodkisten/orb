import { createServer } from 'node:net';

import {
  createFrameReader,
  encodeFrame,
  failure,
  MAX_REQUEST_BYTES,
  ProtocolError,
  success,
  validateRequest,
} from './session-protocol.mjs';

import { prepareSocket, secureSocket } from './session-socket.mjs';

function attachClient(client, dispatch, options) {
  const reader = createFrameReader(MAX_REQUEST_BYTES);
  const controller = new AbortController();

  let handled = false;
  let deadline;

  function armDeadline(timeoutMs) {
    clearTimeout(deadline);

    deadline = setTimeout(() => {
      controller.abort();
      client.destroy();
    }, timeoutMs);

    deadline.unref();
  }

  armDeadline(options.timeoutMs);

  client.once('close', () => {
    clearTimeout(deadline);
    controller.abort();
  });

  client.on('error', () => {
    controller.abort();
    client.destroy();
  });

  client.on('data', async (chunk) => {
    if (handled) {
      controller.abort();
      client.destroy();
      return;
    }

    let request;

    try {
      request = reader.push(chunk);

      if (request === null) {
        return;
      }

      handled = true;
      request = validateRequest(request);

      if (request.operation === 'mosaico.capture.run') {
        armDeadline(options.captureTimeoutMs);
      }

      const result = await dispatch(request, {
        signal: controller.signal,
      });

      if (!client.destroyed && !controller.signal.aborted) {
        client.end(encodeFrame(success(request.id, result)));
      }
    } catch (error) {
      handled = true;

      if (!client.destroyed) {
        const id = typeof request?.id === 'string' ? request.id.slice(0, 128) : null;

        client.end(encodeFrame(failure(id, error)));
      }
    }
  });
}

function listen(server, path) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);

    server.listen(path, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

export async function startSessionServer({
  path,
  dispatch,
  timeoutMs = 30000,
  captureTimeoutMs = 115000,
  maxConnections = 16,
  maxInFlight = 16,
}) {
  if (
    !Number.isSafeInteger(maxInFlight) ||
    maxInFlight < 1 ||
    maxInFlight > 128 ||
    !Number.isSafeInteger(maxConnections) ||
    maxConnections < 1 ||
    maxConnections > 128 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 100 ||
    timeoutMs > 120000 ||
    !Number.isSafeInteger(captureTimeoutMs) ||
    captureTimeoutMs < timeoutMs ||
    captureTimeoutMs > 120000
  ) {
    throw new Error('Invalid server configuration');
  }

  await prepareSocket(path);

  const clients = new Set();
  const inFlight = new Set();
  let stopping = false;

  async function boundedDispatch(request, context) {
    if (stopping || inFlight.size >= maxInFlight) {
      throw new ProtocolError('SERVICE_BUSY', 'Session service capacity unavailable');
    }

    const operation = Promise.resolve().then(() => {
      context.signal.throwIfAborted();
      return dispatch(request, context);
    });

    inFlight.add(operation);

    try {
      return await operation;
    } finally {
      inFlight.delete(operation);
    }
  }

  const server = createServer((client) => {
    if (clients.size >= maxConnections) {
      client.destroy();
      return;
    }

    clients.add(client);

    client.once('close', () => {
      clients.delete(client);
    });

    attachClient(client, boundedDispatch, {
      timeoutMs,
      captureTimeoutMs,
    });
  });

  await listen(server, path);

  let cleanup;

  try {
    cleanup = await secureSocket(path);
  } catch (error) {
    server.close();
    throw error;
  }

  let closing;

  return {
    path,

    close() {
      stopping = true;
      closing ??= new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });

        for (const client of clients) {
          client.destroy();
        }
      })
        .then(() => Promise.allSettled(inFlight))
        .finally(cleanup);

      return closing;
    },
  };
}
