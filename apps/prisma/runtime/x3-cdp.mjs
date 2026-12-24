// Connect only to the dedicated container's local page-level CDP endpoint.
export function selectHomeTarget(targets) {
  if (!Array.isArray(targets)) return null;
  return (
    targets.find((target) => {
      if (target?.type !== 'page') return false;
      try {
        const page = new URL(target.url);
        const socket = new URL(target.webSocketDebuggerUrl);
        return (
          ['https://x.com', 'https://www.x.com'].includes(page.origin) &&
          /^\/home\/?$/.test(page.pathname) &&
          socket.protocol === 'ws:' &&
          socket.hostname === '127.0.0.1' &&
          socket.port === '9222' &&
          /^\/devtools\/page\/[\w-]+$/.test(socket.pathname) &&
          !socket.username &&
          !socket.password &&
          !socket.search &&
          !socket.hash
        );
      } catch {
        return false;
      }
    }) ?? null
  );
}

export async function connectPage(
  target,
  {
    timeoutMs = 6000,
    connectTimeoutMs = timeoutMs,
    commandTimeoutMs = timeoutMs,
    WebSocketImpl = globalThis.WebSocket,
  } = {},
) {
  for (const value of [connectTimeoutMs, commandTimeoutMs]) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error('Invalid CDP timeout');
    }
  }

  const endpoint = new URL(target.webSocketDebuggerUrl);

  if (
    endpoint.protocol !== 'ws:' ||
    endpoint.hostname !== '127.0.0.1' ||
    endpoint.port !== '9222' ||
    !/^\/devtools\/page\/[\w-]+$/.test(endpoint.pathname) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error('Invalid CDP endpoint');
  }

  const socket = new WebSocketImpl(endpoint.href);

  const pending = new Map();
  const subscribers = new Set();

  let sequence = 0;
  let closed = false;

  function rejectPending(message) {
    for (const request of pending.values()) {
      clearTimeout(request.timer);
      request.reject(new Error(message));
    }

    pending.clear();
  }

  function terminate(message) {
    if (closed) return;

    closed = true;

    subscribers.clear();
    rejectPending(message);

    try {
      socket.close();
    } catch {}
  }

  socket.addEventListener('close', () => {
    terminate('CDP connection closed');
  });

  socket.addEventListener('error', () => {
    terminate('CDP connection error');
  });

  socket.addEventListener('message', ({ data }) => {
    if (closed) return;

    let message;

    try {
      message = JSON.parse(data);
    } catch {
      terminate('Invalid CDP message');
      return;
    }

    if (typeof message.method === 'string') {
      for (const subscriber of subscribers) {
        try {
          Promise.resolve(subscriber(message.method, message.params)).catch(() => {});
        } catch {}
      }

      return;
    }

    const request = pending.get(message.id);

    if (!request) return;

    pending.delete(message.id);
    clearTimeout(request.timer);

    if (message.error) {
      request.reject(new Error('CDP command rejected'));
    } else {
      request.resolve(message.result);
    }
  });

  try {
    await new Promise((resolve, reject) => {
      let timer;

      function cleanup() {
        clearTimeout(timer);

        socket.removeEventListener('open', onOpen);

        socket.removeEventListener('error', onFailure);

        socket.removeEventListener('close', onFailure);
      }

      function onOpen() {
        cleanup();
        resolve();
      }

      function onFailure() {
        cleanup();

        reject(new Error('CDP handshake failed'));
      }

      socket.addEventListener('open', onOpen);
      socket.addEventListener('error', onFailure);
      socket.addEventListener('close', onFailure);

      timer = setTimeout(() => {
        cleanup();

        reject(new Error('CDP handshake timeout'));
      }, connectTimeoutMs);
    });
  } catch (error) {
    terminate('CDP handshake failed');
    throw error;
  }

  return {
    send(method, params = {}) {
      if (closed || socket.readyState !== 1) {
        return Promise.reject(new Error('CDP unavailable'));
      }

      return new Promise((resolve, reject) => {
        const id = ++sequence;

        const timer = setTimeout(() => {
          if (!pending.delete(id)) return;

          reject(new Error('CDP command timeout'));
        }, commandTimeoutMs);

        pending.set(id, {
          resolve,
          reject,
          timer,
        });

        try {
          socket.send(
            JSON.stringify({
              id,
              method,
              params,
            }),
          );
        } catch (error) {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        }
      });
    },

    subscribe(callback) {
      if (closed) {
        throw new Error('CDP unavailable');
      }

      subscribers.add(callback);

      return () => {
        subscribers.delete(callback);
      };
    },

    close() {
      terminate('CDP connection closed');
    },
  };
}
