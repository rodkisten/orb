import type { PulseEvent, PulseSink } from "../core/telemetry/pulse";

export interface PulseEnvironment {
  ORB_PULSE_ENABLED?: string;
  ORB_PULSE?: {
    writeDataPoint(point: {
      indexes: string[];
      blobs: string[];
      doubles: number[];
    }): void;
  };
}

export function createWorkerPulseSink(env: PulseEnvironment): PulseSink {
  return (event: PulseEvent) => {
    console.info(JSON.stringify(event));
    if (env.ORB_PULSE_ENABLED !== "true" || !env.ORB_PULSE) return;
    try {
      env.ORB_PULSE.writeDataPoint({
        indexes: ["orb"],
        blobs: [
          "orb-api",
          event.stage,
          event.ok ? "success" : "error",
          event.operation,
          event.traceId ?? "",
          event.spanId ?? "",
          event.parentSpanId ?? "",
        ],
        doubles: [event.durationMs, event.status ?? 0, event.startedAt],
      });
    } catch {
      console.warn("orb.pulse: analytics write failed");
    }
  };
}
