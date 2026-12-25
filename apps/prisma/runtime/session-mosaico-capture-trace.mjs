import { randomUUID } from "node:crypto";

export function captureRemainingMs(deadline, leaseUntil, now = Date.now()) {
  return Math.max(0, Math.min(deadline - 5000, leaseUntil - 15000) - now);
}

const phases = new Set([
  "bootstrap",
  "cdp-connect",
  "network-enable",
  "navigation",
  "readiness",
  "dom-execution",
  "coordinator",
  "acquire",
  "execute",
  "persist",
  "release",
]);
const reasons = new Set([
  "OK",
  "TIME_LIMIT",
  "LEASE_LOST",
  "ABORTED",
  "ROUTE_UNCONFIRMED",
  "ACCOUNT_UNCONFIRMED",
  "UPSTREAM_BLOCKED",
  "RATE_LIMITED",
  "TRANSPORT_UNAVAILABLE",
  "POST_LIMIT",
  "SCROLL_LIMIT",
  "NO_NEW_POSTS",
  "NO_SCROLL_MOVEMENT",
  "NOT_DUE",
  "PERSISTENCE_UNCERTAIN",
]);

export function createCaptureTrace({
  emit = (event) => console.info(JSON.stringify(event)),
  now = () => performance.now(),
} = {}) {
  const traceId = randomUUID();

  async function phase(name, operation) {
    if (!phases.has(name)) throw new Error("INVALID_CAPTURE_PHASE");

    const started = now();

    let outcome = "OK";

    try {
      const result = await operation();
      const reason = result?.reason ?? result?.code;

      if (typeof reason === "string") {
        outcome = reasons.has(reason) ? reason : "OTHER";
      }

      return result;
    } catch (error) {
      outcome = error?.name === "TimeoutError" ? "TIME_LIMIT" : "ERROR";

      throw error;
    } finally {
      try {
        emit({
          service: "prisma-capture-trace",
          traceId,
          phase: name,
          outcome,
          elapsedMs: Math.max(0, Math.round(now() - started)),
        });
      } catch {
        // Telemetry must never change capture behavior.
      }
    }
  }

  return { phase };
}
