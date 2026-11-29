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
  const durationMs = Math.max(0, performance.now() - started);
  const ok = status !== null && status >= 200 && status < 300;
  console.info(
    JSON.stringify({
      component: "orb.pulse",
      stage,
      operation,
      durationMs,
      status,
      ok,
    }),
  );
  if (env?.ORB_PULSE_ENABLED !== "true" || !env.ORB_PULSE) return;
  try {
    env.ORB_PULSE.writeDataPoint({
      indexes: ["orb"],
      blobs: ["orb-api", stage, ok ? "success" : "error", operation],
      doubles: [durationMs, status ?? 0],
    });
  } catch {
    console.warn("orb.pulse: analytics write failed");
  }
}
