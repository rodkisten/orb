// Transport-independent protocol. The caller must authenticate before attaching.
export function attachBrowserProtocol(engine, transport) {
  let closed = false;
  let stop = null;
  let queue = Promise.resolve();
  let pending = 0;
  const send = (message) => {
    if (!closed) transport.send(JSON.stringify(message));
  };
  const dispatch = async (request) => {
    const { method, tab, params = {} } = request;
    switch (method) {
      case "tabs":
        return engine.tabs();
      case "open":
        return engine.open();
      case "activate":
        return engine.activate(tab);
      case "navigate":
        return engine.navigate(tab, params.url);
      case "scroll":
        return engine.scroll(tab, params);
      case "stream.stop":
        if (stop) await stop();
        stop = null;
        return;
      case "stream.start":
        if (stop) await stop();
        stop = null;
        stop = await engine.screencast(tab, ({ data }) => {
          if (!closed && transport.bufferedAmount < 512 * 1024) {
            transport.send(Buffer.from(data, "base64"));
          }
        });
        return;
      default:
        throw new Error("Unsupported method");
    }
  };
  return {
    receive(raw) {
      if (
        closed ||
        pending >= 32 ||
        typeof raw !== "string" ||
        Buffer.byteLength(raw) > 16384
      )
        return false;
      let request;
      try {
        request = JSON.parse(raw);
      } catch {
        return false;
      }
      if (
        !request ||
        typeof request.id !== "string" ||
        request.id.length > 128 ||
        typeof request.method !== "string"
      )
        return false;
      pending++;
      queue = queue
        .then(async () => {
          if (closed) return;
          try {
            const result = await dispatch(request);
            send({ id: request.id, ok: true, result: result ?? null });
          } catch {
            send({ id: request.id, ok: false, error: "Request failed" });
          }
        })
        .catch(() => {})
        .finally(() => {
          pending--;
        });
      return true;
    },
    async close() {
      closed = true;
      await queue;
      if (stop) await stop();
      stop = null;
    },
  };
}
