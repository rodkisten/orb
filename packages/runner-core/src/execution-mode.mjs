const fastTasks = new Set([
  "typecheck",
  "npm-typecheck",
  "affected-typecheck",
  "format",
  "rust-check",
  "rust-format",
  "python-check",
  "python-format",
]);

// Trust must be established by the server for the exact immutable revision.
export function selectExecutionMode(
  plan,
  {
    requestedMode = "isolated",
    trustedRevision = false,
    persistentAvailable = false,
  } = {},
) {
  if (!["fast", "isolated", "clean"].includes(requestedMode))
    throw new Error("Unsupported execution mode");
  if (requestedMode === "clean") return "clean";
  if (
    requestedMode === "fast" &&
    trustedRevision === true &&
    persistentAvailable === true &&
    fastTasks.has(plan.task)
  )
    return "fast";
  return "isolated";
}
