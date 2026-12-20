const known = new Map([
  ["Git checkout failed", "checkout_failed"],
  ["BuildKit preparation failed", "build_failed"],
  ["Prepared image unavailable", "image_unavailable"],
  ["Commit image not prepared", "image_not_prepared"],
  ["Job completion conflict", "completion_conflict"],
  ["Invalid build target", "invalid_build_target"],
  ["Invalid checkout target", "invalid_checkout_target"],
]);

export function classifyRunnerError(error) {
  const message = error instanceof Error ? error.message : "";
  if (message === "Runner disk pressure")
    return {
      code: "disk_full",
      type: "StoragePressure",
      retryable: true,
      storage: error.storage,
    };
  if (error && error.code === "PHASE_TIMEOUT")
    return {
      code: "phase_timeout",
      type: "PhaseTimeout",
      retryable: true,
      phase: error.phase,
    };

  return {
    code: known.get(message) ?? "execution_unconfirmed",
    ...(message === "BuildKit preparation failed"
      ? (error.buildDiagnostic ?? {})
      : {}),
    type: error instanceof Error ? error.name : "UnknownError",
  };
}
