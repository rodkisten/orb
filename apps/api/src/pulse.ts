export function pulse(
  stage: "mcp.transport" | "github.transport",
  started: number,
  status: number | null,
): void {
  console.info(
    JSON.stringify({
      component: "orb.pulse",
      stage,
      durationMs: Math.max(0, performance.now() - started),
      status,
      ok: status !== null && status >= 200 && status < 300,
    }),
  );
}
