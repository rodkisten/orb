import { AsyncLocalStorage } from "node:async_hooks";

type PulseContext = {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  env: PulseEnvironment;
};

const context = new AsyncLocalStorage<PulseContext>();

export function withPulseTrace<T>(env: PulseEnvironment, run: () => T): T {
  return context.run(
    { traceId: crypto.randomUUID(), spanId: crypto.randomUUID(), env },
    run,
  );
}

export function withPulseSpan<T>(run: () => T): T {
  const parent = context.getStore();
  if (!parent) return run();
  return context.run(
    { ...parent, parentSpanId: parent.spanId, spanId: crypto.randomUUID() },
    run,
  );
}

export interface PulseDataset {
  writeDataPoint(point: {
    indexes: string[];
    blobs: string[];
    doubles: number[];
  }): void;
}

export interface PulseEnvironment {
  ORB_PULSE?: PulseDataset;
  ORB_PULSE_ENABLED?: string;
}

export function pulse(
  stage: "mcp.transport" | "github.transport" | "mcp.tool" | "github.auth",
  started: number,
  status: number | null,
  env?: PulseEnvironment,
  operation: string = stage,
): void {
  const active = context.getStore();
  env ??= active?.env;
  const spanId =
    stage === "mcp.transport" || stage === "mcp.tool"
      ? active?.spanId
      : crypto.randomUUID();
  const parentSpanId =
    stage === "mcp.transport" || stage === "mcp.tool"
      ? active?.parentSpanId
      : active?.spanId;
  const durationMs = Math.max(0, performance.now() - started);
  const startedAt = performance.timeOrigin + started;
  const ok = status !== null && status >= 200 && status < 300;
  console.info(
    JSON.stringify({
      component: "orb.pulse",
      stage,
      operation,
      traceId: active?.traceId,
      spanId,
      parentSpanId,
      startedAt,
      durationMs,
      status,
      ok,
    }),
  );
  if (env?.ORB_PULSE_ENABLED !== "true" || !env.ORB_PULSE) return;
  try {
    env.ORB_PULSE.writeDataPoint({
      indexes: ["orb"],
      blobs: [
        "orb-api",
        stage,
        ok ? "success" : "error",
        operation,
        active?.traceId ?? "",
        spanId ?? "",
        parentSpanId ?? "",
      ],
      doubles: [durationMs, status ?? 0, startedAt],
    });
  } catch {
    console.warn("orb.pulse: analytics write failed");
  }
}
