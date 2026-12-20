const terminal = new Set(["succeeded", "failed", "timed_out", "canceled"]);
const clients = new Set();

export function streamJobLogs(req, res, { id, queue, logs }) {
  let cursor = Number(
    req.headers["last-event-id"] ??
      new URL(req.url, "http://localhost").searchParams.get("after") ??
      0,
  );
  if (!Number.isSafeInteger(cursor) || cursor < 0 || clients.size >= 32) {
    res.writeHead(clients.size >= 32 ? 503 : 400);
    res.end();
    return;
  }
  clients.add(res);
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  let timer;
  let heartbeat = Date.now();
  let closed = false;
  const cleanup = () => {
    closed = true;
    clearTimeout(timer);
    clients.delete(res);
    res.removeListener("drain", pump);
  };
  res.once("close", cleanup);
  res.once("error", cleanup);
  const deadline = setTimeout(() => res.end(), 60000);
  res.once("close", () => clearTimeout(deadline));
  function pump() {
    if (closed || res.destroyed || res.writableEnded) return;
    try {
      const job = queue.get(id);
      const page = logs.read(id, cursor, 32);
      for (const event of page.events) {
        cursor = event.seq;
        if (
          !res.write(
            `id: ${cursor}\nevent: log\ndata: ${JSON.stringify(event)}\n\n`,
          )
        ) {
          res.once("drain", pump);
          return;
        }
      }
      if (!page.hasMore && (!job || terminal.has(job.state))) {
        res.end(
          `event: done\ndata: ${JSON.stringify({ state: job?.state ?? "missing", cursor })}\n\n`,
        );
        return;
      }
      if (Date.now() - heartbeat >= 10000) {
        heartbeat = Date.now();
        if (!res.write(": heartbeat\n\n")) {
          res.once("drain", pump);
          return;
        }
      }
      timer = setTimeout(pump, page.hasMore ? 0 : 250);
    } catch {
      res.end('event: error\ndata: {"error":"stream unavailable"}\n\n');
    }
  }
  pump();
}
