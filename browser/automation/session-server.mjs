import { createServer } from 'node:net';

import {
  createFrameReader,
  encodeFrame,
  failure,
  MAX_REQUEST_BYTES,
  success,
} from './session-protocol.mjs';

import { prepareSocket, secureSocket } from './session-socket.mjs';

function attachClient(client, dispatch, options) {
  const reader = createFrameReader(MAX_REQUEST_BYTES);

  let handled = false;

  client.setTimeout(options.timeoutMs, () => {
    client.destroy();
  });

  client.on('error', () => client.destroy());

  client.on('data', async (chunk) => {
    if (handled) {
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

      const result = await dispatch(request);

      if (!client.destroyed) {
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
  maxConnections = 16,
}) {
  if (
    !Number.isSafeInteger(maxConnections) ||
    maxConnections < 1 ||
    maxConnections > 128 ||
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 100 ||
    timeoutMs > 120000
  ) {
    throw new Error('Invalid server configuration');
  }

  await prepareSocket(path);

  const clients = new Set();

  const server = createServer((client) => {
    if (clients.size >= maxConnections) {
      client.destroy();
      return;
    }

    clients.add(client);

    client.once('close', () => {
      clients.delete(client);
    });

    attachClient(client, dispatch, { timeoutMs });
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
      closing ??= new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) reject(error);
          else resolve();
        });

        for (const client of clients) {
          client.destroy();
        }
      }).finally(cleanup);

      return closing;
    },
  };
}
