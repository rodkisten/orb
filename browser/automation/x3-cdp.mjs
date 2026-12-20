// Connect only to the dedicated container's local page-level CDP endpoint.
export function selectHomeTarget(targets) {
  if (!Array.isArray(targets)) return null;
  return (
    targets.find((target) => {
      if (target?.type !== "page") return false;
      try {
        const page = new URL(target.url);
        const socket = new URL(target.webSocketDebuggerUrl);
        return (
          ["https://x.com", "https://www.x.com"].includes(page.origin) &&
          /^\/home\/?$/.test(page.pathname) &&
          socket.protocol === "ws:" &&
          socket.hostname === "127.0.0.1" &&
          socket.port === "9222" &&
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

export async function connectPage(target, { timeoutMs = 6000 } = {}) {
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  const pending = new Map();
  const subscribers = new Set();
  let sequence = 0;
  const rejectPending = () => {
    for (const { reject } of pending.values())
      reject(new Error("CDP connection closed"));
    pending.clear();
  };
  const deadline = setTimeout(() => {
    rejectPending();
    socket.close();
  }, timeoutMs);
  socket.addEventListener("close", rejectPending);
  socket.addEventListener("error", rejectPending);
  socket.addEventListener("message", ({ data }) => {
    try {
      const message = JSON.parse(data);
      if (typeof message.method === "string") {
        for (const subscriber of subscribers)
          subscriber(message.method, message.params);
        return;
      }
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error("CDP command rejected"));
      else request.resolve(message.result);
    } catch {
      socket.close();
    }
  });

  try {
    await new Promise((resolve, reject) => {
      socket.addEventListener("open", resolve, { once: true });
      socket.addEventListener("error", reject, { once: true });
      socket.addEventListener("close", reject, { once: true });
    });
    return {
      send(method, params = {}) {
        if (socket.readyState !== WebSocket.OPEN)
          return Promise.reject(new Error("CDP unavailable"));
        return new Promise((resolve, reject) => {
          const id = ++sequence;
          pending.set(id, { resolve, reject });
          try {
            socket.send(JSON.stringify({ id, method, params }));
          } catch (error) {
            pending.delete(id);
            reject(error);
          }
        });
      },
      subscribe(callback) {
        subscribers.add(callback);
        return () => subscribers.delete(callback);
      },
      close() {
        subscribers.clear();
        clearTimeout(deadline);
        rejectPending();
        socket.close();
      },
    };
  } catch (error) {
    clearTimeout(deadline);
    socket.close();
    throw error;
  }
}
