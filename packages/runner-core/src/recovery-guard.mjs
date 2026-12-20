// Recovery is deliberately fail-closed.
// Missing or ambiguous evidence must never authorize queue mutation.

export function assertRecoverySafe({
  serviceState,
  mainPid,
  controlPid,
  draining,
  containers,
  builds,
}) {
  if (serviceState !== "inactive")
    throw new Error("Runner service is not inactive");

  if (mainPid !== 0 || controlPid !== 0)
    throw new Error("Runner processes remain active");

  if (draining !== 1) throw new Error("Runner admission is not blocked");

  if (!Array.isArray(containers) || containers.length !== 0)
    throw new Error("Runner container cleanup is unconfirmed");

  if (!Array.isArray(builds))
    throw new Error("BuildKit history is unavailable");

  for (const build of builds) {
    assertTerminalBuild(build);
  }
}

function assertTerminalBuild(build) {
  if (!build || typeof build !== "object")
    throw new Error("Invalid BuildKit history record");

  if (!["Completed", "Error", "Canceled"].includes(build.status))
    throw new Error("BuildKit operation may still be active");

  if (
    typeof build.completed_at !== "string" ||
    !Number.isFinite(Date.parse(build.completed_at))
  )
    throw new Error("BuildKit completion is unconfirmed");
}

export function parseBuildHistory(output) {
  if (typeof output !== "string")
    throw new Error("BuildKit history is unavailable");

  return output
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}
