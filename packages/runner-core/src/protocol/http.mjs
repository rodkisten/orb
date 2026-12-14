import {
  createOrbResult,
  OrbProtocolError,
  serializeOrbResult,
} from "./result.mjs";

export const PROTOCOL_HEADER = "x-orb-protocol";

const httpErrors = {
  400: "INVALID_INPUT",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "INVALID_INPUT",
  405: "UNSUPPORTED_CAPABILITY",
  408: "TIMEOUT",
  409: "CONCURRENT_MUTATION",
  413: "INVALID_INPUT",
  422: "VALIDATION_FAILURE",
  429: "LOCK_CONTENTION",
  500: "INTERNAL_FAILURE",
  502: "SERVICE_UNAVAILABLE",
  503: "SERVICE_UNAVAILABLE",
  504: "TIMEOUT",
};

const states = {
  queued: "queued",
  pending: "queued",
  running: "running",
  succeeded: "succeeded",
  failed: "failed",
  timed_out: "failed",
  canceled: "cancelled",
  cancelled: "cancelled",
  blocked: "blocked",
  paused: "paused",
  partial: "partial",
};

const domainErrors = {
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  WORKTREE_PROJECT_LIMIT: "WORKTREE_LIMIT",
  WORKTREE_GLOBAL_LIMIT: "WORKTREE_LIMIT",
  STALE_HEAD: "STALE_HEAD",
  DIRTY_WORKTREE: "DIRTY_WORKTREE",
  RUNNER_STORAGE_MAINTENANCE: "SERVICE_UNAVAILABLE",
  RUNNER_DRAINING: "SERVICE_UNAVAILABLE",
  storage_maintenance: "SERVICE_UNAVAILABLE",
};

const validId = (value) =>
  typeof value === "string" && /^[a-zA-Z0-9_.:-]{1,128}$/.test(value);

export function negotiateProtocol(headers) {
  const version = headers?.[PROTOCOL_HEADER];

  if (version === undefined) return "legacy";
  if (version === "1") return "v1";

  return "unsupported";
}

export function adaptHttpResponse({
  statusCode,
  payload,
  requestId,
  traceId,
  durationMs = 0,
  method = "GET",
  pathname = "/",
}) {
  const body = payload && typeof payload === "object" ? payload : {};

  const operationId = [body.operationId, body.id, body.jobId, requestId].find(
    validId,
  );

  const base = {
    operationId,
    traceId,
    durationMs,
    data: payload,
  };

  if (statusCode >= 400) {
    const code =
      domainErrors[body.code] ?? httpErrors[statusCode] ?? "INTERNAL_FAILURE";

    const outcomeConfirmed = statusCode < 500 || method === "GET";

    return createOrbResult({
      ...base,
      status: "failed",
      error: new OrbProtocolError(
        code,
        statusCode >= 500
          ? "Service request failed"
          : typeof body.error === "string"
            ? body.error
            : "Request rejected",
        {
          retryable:
            outcomeConfirmed && [429, 502, 503, 504].includes(statusCode),
          outcomeConfirmed,
        },
      ),
    });
  }

  if (statusCode === 202) {
    return createOrbResult({
      ...base,
      status: "queued",
      nextActions: [
        {
          kind: "poll",
          operationId,
        },
      ],
    });
  }

  const isJobStatus =
    method === "GET" && /\/jobs\/[a-f0-9-]{36}$/.test(pathname);

  if (isJobStatus) {
    const state = states[body.state ?? body.status];

    if (!state) {
      return createOrbResult({
        ...base,
        status: "blocked",
        error: new OrbProtocolError("AMBIGUOUS_OUTCOME", "Unknown job state", {
          outcomeConfirmed: false,
        }),
      });
    }

    const exitCode = Number.isInteger(body.result?.exitCode)
      ? body.result.exitCode
      : Number.isInteger(body.exitCode)
        ? body.exitCode
        : null;

    if (state === "succeeded" && exitCode !== null && exitCode !== 0) {
      return createOrbResult({
        ...base,
        status: "blocked",
        exitCode,
        error: new OrbProtocolError(
          "AMBIGUOUS_OUTCOME",
          "Job state conflicts with exit code",
          { outcomeConfirmed: false },
        ),
      });
    }

    const error =
      state === "failed"
        ? new OrbProtocolError(
            body.state === "timed_out" ? "TIMEOUT" : "PROCESS_FAILURE",
            "Job execution failed",
          )
        : state === "cancelled"
          ? new OrbProtocolError("CANCELLED", "Job execution cancelled")
          : null;

    return createOrbResult({
      ...base,
      status: state,
      exitCode,
      error,
      diagnostics: Array.isArray(body.result?.diagnostics)
        ? body.result.diagnostics
        : [],
      evidence: [
        {
          kind: "job-state",
          operationId,
          state,
          exitCode,
        },
      ],
    });
  }

  return createOrbResult({
    ...base,
    status: "succeeded",
    evidence: [
      {
        kind: "http-response",
        method,
        pathname,
        statusCode,
      },
    ],
  });
}

export function createProtocolReply(
  req,
  res,
  {
    requestId = crypto.randomUUID(),
    traceId = crypto.randomUUID(),
    now = Date.now,
  } = {},
) {
  const started = now();
  const protocol = negotiateProtocol(req.headers);

  return function reply(statusCode, payload) {
    let output;
    const headers = {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Vary: "X-Orb-Protocol",
    };

    if (protocol === "unsupported") {
      statusCode = 406;
      output = JSON.stringify({
        error: "Unsupported Orb protocol version",
        supportedVersions: [1],
      });
    } else if (protocol === "v1") {
      headers["X-Orb-Protocol"] = "1";

      try {
        output = serializeOrbResult(
          adaptHttpResponse({
            statusCode,
            payload,
            requestId,
            traceId,
            durationMs: Math.max(0, now() - started),
            method: req.method,
            pathname: new URL(req.url ?? "/", "http://localhost").pathname,
          }),
        );
      } catch {
        statusCode = 500;

        output = serializeOrbResult(
          createOrbResult({
            operationId: requestId,
            traceId,
            status: "failed",
            error: new OrbProtocolError(
              "INTERNAL_FAILURE",
              "Response adaptation failed",
              { outcomeConfirmed: false },
            ),
          }),
        );
      }
    } else {
      output = JSON.stringify(payload);
    }

    res.writeHead(statusCode, headers);
    res.end(output);
  };
}
