import { AsyncLocalStorage } from "node:async_hooks";

export type PulseStage =
  | "mcp.transport"
  | "github.transport"
  | "mcp.tool"
  | "github.auth";

export interface PulseEvent {
  component: "orb.pulse";
  stage: PulseStage;
  operation: string;
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  startedAt: number;
  durationMs: number;
  status: number | null;
  ok: boolean;
}

export type PulseSink = (event: PulseEvent) => void;
type PulseContext = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
};

export function createPulse(sink: PulseSink) {
  const context = new AsyncLocalStorage<PulseContext>();

  function withTrace<T>(run: () => T): T {
    return context.run(
      { traceId: crypto.randomUUID(), spanId: crypto.randomUUID() },
      run,
    );
  }

  function withSpan<T>(run: () => T): T {
    const parent = context.getStore();
    if (!parent) return run();
    return context.run(
      { ...parent, parentSpanId: parent.spanId, spanId: crypto.randomUUID() },
      run,
    );
  }

  function record(
    stage: PulseStage,
    started: number,
    status: number | null,
    operation: string = stage,
  ): void {
    const active = context.getStore();
    const nested = stage === "github.transport" || stage === "github.auth";
    const event: PulseEvent = {
      component: "orb.pulse",
      stage,
      operation,
      traceId: active?.traceId,
      spanId: nested ? crypto.randomUUID() : active?.spanId,
      parentSpanId: nested ? active?.spanId : active?.parentSpanId,
      startedAt: performance.timeOrigin + started,
      durationMs: Math.max(0, performance.now() - started),
      status,
      ok: status !== null && status >= 200 && status < 300,
    };
    try {
      sink(event);
    } catch {
      // Telemetry must never change an operation's outcome.
    }
  }

  return { withTrace, withSpan, record };
}
