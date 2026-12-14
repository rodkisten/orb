export function retryableRunnerJob(job: Record<string, unknown>) {
  if (job.state !== "failed") return false;

  if (
    !job.result ||
    typeof job.result !== "object" ||
    Array.isArray(job.result)
  ) {
    return false;
  }

  const result = job.result as Record<string, unknown>;

  return (
    result.cleanupConfirmed === true &&
    typeof result.exitCode === "number" &&
    Number.isInteger(result.exitCode) &&
    result.exitCode !== 0
  );
}

export function readOriginalRunnerArgs(
  job: Record<string, unknown>,
): string[] | undefined {
  if (job.cli_args === null) return undefined;

  if (typeof job.cli_args !== "string") {
    throw new Error("RUNNER_ORIGINAL_ARGS_UNAVAILABLE");
  }

  const value: unknown = JSON.parse(job.cli_args);

  if (
    !Array.isArray(value) ||
    value.length > 64 ||
    value.some(
      (arg) =>
        typeof arg !== "string" || arg.length > 4096 || arg.includes("\0"),
    )
  ) {
    throw new Error("RUNNER_INVALID_ORIGINAL_ARGS");
  }

  return value as string[];
}
