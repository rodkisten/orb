export interface ErrorCatcherOptions {
  dsn: string;
  environment?: string;
  release?: string;
  transport?: typeof fetch;
}

export function createErrorCatcher(options: ErrorCatcherOptions) {
  const dsn = new URL(options.dsn);
  const project = dsn.pathname.replace(/^\//, "");
  if (dsn.protocol !== "https:" || dsn.hostname !== "errors.migos.club" || !/^\d+$/.test(project) || !dsn.username || dsn.password) {
    throw new Error("Invalid Rustrak DSN");
  }
  const endpoint = new URL(`/api/${project}/envelope/`, dsn.origin);
  endpoint.searchParams.set("sentry_key", dsn.username);
  endpoint.searchParams.set("sentry_version", "7");
  const transport = options.transport ?? globalThis.fetch.bind(globalThis);
  let windowStart = 0;
  let count = 0;
  let pending = 0;

  async function capture(error: unknown): Promise<boolean> {
    const now = Date.now();
    if (now - windowStart >= 60_000) {
      windowStart = now;
      count = 0;
    }
    if (count >= 10 || pending >= 3) return false;
    count++;
    pending++;
    try {
      const event_id = crypto.randomUUID().replaceAll("-", "");
      // Avoid raw exception messages, URLs, request data and arbitrary objects.
      const type = error instanceof TypeError ? "TypeError" :
        error instanceof RangeError ? "RangeError" :
        error instanceof SyntaxError ? "SyntaxError" : "Error";
      const payload = JSON.stringify({
        event_id,
        timestamp: new Date(now).toISOString(),
        platform: "javascript",
        level: "error",
        environment: options.environment ?? "production",
        release: options.release,
        exception: { values: [{ type, value: "Captured exception" }] },
      });
      const body = [
        JSON.stringify({ event_id, dsn: options.dsn }),
        JSON.stringify({ type: "event", length: new TextEncoder().encode(payload).length }),
        payload,
      ].join("\n") + "\n";
      const response = await transport(endpoint, {
        method: "POST",
        body,
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        keepalive: true,
        signal: AbortSignal.timeout(10_000),
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      pending--;
    }
  }
  return { capture };
}
