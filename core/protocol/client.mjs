import {
  assertOrbResult,
  createOrbResult,
  OrbProtocolError,
} from "./result.mjs";

export function decodeServicePayload(payload, version) {
  if (version === null || version === undefined) {
    return {
      protocol: "legacy",
      data: payload,
      result: null,
    };
  }

  if (version !== "1") {
    throw new OrbProtocolError(
      "UNSUPPORTED_CAPABILITY",
      "Unsupported service response protocol",
    );
  }

  let result;

  try {
    result = assertOrbResult(payload);
  } catch {
    throw new OrbProtocolError(
      "VALIDATION_FAILURE",
      "Invalid versioned service response",
      { outcomeConfirmed: false },
    );
  }

  return {
    protocol: "v1",
    data: result.data,
    result,
  };
}

export async function readServicePayload(response) {
  return decodeServicePayload(
    await response.json(),
    response.headers.get("x-orb-protocol"),
  );
}

const stateMap = new Map([
  ["queued", "queued"],
  ["running", "running"],
  ["succeeded", "succeeded"],
  ["failed", "failed"],
  ["timed_out", "failed"],
  ["canceled", "cancelled"],
  ["cancelled", "cancelled"],
]);

export function adaptJobSnapshot(snapshot, traceId) {
  const state = stateMap.get(snapshot.state);

  const base = {
    operationId: snapshot.id,
    traceId,
    data: snapshot,
    exitCode: Number.isInteger(snapshot.exitCode) ? snapshot.exitCode : null,
  };

  if (
    !state ||
    (state === "succeeded" && base.exitCode !== null && base.exitCode !== 0)
  ) {
    return createOrbResult({
      ...base,
      status: "blocked",
      error: new OrbProtocolError(
        "AMBIGUOUS_OUTCOME",
        "Job outcome could not be confirmed",
        { outcomeConfirmed: false },
      ),
    });
  }

  const error =
    state === "failed"
      ? new OrbProtocolError(
          snapshot.state === "timed_out" ? "TIMEOUT" : "PROCESS_FAILURE",
          "Job execution failed",
        )
      : state === "cancelled"
        ? new OrbProtocolError("CANCELLED", "Job execution cancelled")
        : null;

  const evidence = [
    {
      kind: "executor-job-state",
      source: snapshot.source,
      id: snapshot.id,
      state: snapshot.state,
      sha: snapshot.sha ?? null,
      exitCode: base.exitCode,
      cleanupConfirmed: snapshot.cleanupConfirmed === true,
    },
  ];

  return createOrbResult({
    ...base,
    status: state,
    error,
    evidence,
    nextActions: [
      ...(["queued", "running"].includes(state)
        ? [
            {
              kind: "poll",
              source: snapshot.source,
              operationId: snapshot.id,
            },
          ]
        : []),
    ],
  });
}

export function formatProtocolSummary(result) {
  assertOrbResult(result);

  const lines = [
    `operation: ${result.operationId}`,
    `status: ${result.status}`,
    `duration: ${result.durationMs}ms`,
  ];

  if (result.exitCode !== null) {
    lines.push(`exit: ${result.exitCode}`);
  }

  if (result.error) {
    lines.push(`error: ${result.error.code}`);
  }

  if (result.resumeRequired) {
    lines.push("continuation: required");
  }

  lines.push(`evidence: ${result.evidence.length}`);

  return lines.join("\n");
}
