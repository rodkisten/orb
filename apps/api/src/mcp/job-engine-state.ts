export const jobStates = [
  "queued",
  "running",
  "succeeded",
  "failed",
  "timed_out",
  "canceled",
] as const;
export type JobState = (typeof jobStates)[number];

export function normalizeJobState(value: unknown): JobState | "unknown" {
  return jobStates.find((state) => state === value) ?? "unknown";
}

export function isTerminal(state: JobState | "unknown"): boolean {
  return ["succeeded", "failed", "timed_out", "canceled"].includes(state);
}

export async function waitForJob<T extends { state: JobState | "unknown" }>(
  read: (remaining: number) => Promise<T>,
  budgetMs: number,
  delay: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
  now: () => number = Date.now,
) {
  const deadline = now() + budgetMs;
  let status = await read(Math.max(1, deadline - now()));
  while (!isTerminal(status.state) && status.state !== "unknown") {
    const remaining = deadline - now();
    if (remaining < 1000) break;
    await delay(Math.min(1000, remaining));
    if (now() >= deadline) break;
    status = await read(Math.max(1, deadline - now()));
  }
  return {
    status,
    terminal: isTerminal(status.state),
    resumeRequired: !isTerminal(status.state),
  };
}
