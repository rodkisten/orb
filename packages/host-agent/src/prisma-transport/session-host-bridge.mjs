import { randomUUID } from "node:crypto";

import { createSessionClient } from "./session-client.mjs";

import { ProtocolError, validateRequest } from "./session-protocol.mjs";

const OPERATIONS = new Set([
  "health",
  "session.create",
  "session.list",
  "session.status",
  "session.run",
  "session.batch",
  "session.snapshot",
  "session.history",
  "session.diff",
  "network.start",
  "network.stop",
  "network.status",
  "network.list",
  "network.get",
  "network.clear",
  "network.contracts.summary",
  "network.contracts.page",
  "network.contracts.history",
  "network.contracts.diff",
  "session.close",
  "session.takeover",
  "session.pause",
  "session.resume",
]);

const ERROR_MESSAGES = new Map([
  ["SESSION_MANUAL", "Resume the session before automation"],
  ["SESSION_BUSY", "Session ownership is busy"],
  ["SESSION_UNAVAILABLE", "Session unavailable"],
  ["INVALID_REQUEST", "Invalid session request"],
  ["STALE_REFERENCE", "Capture a fresh snapshot"],
  ["SERVICE_BUSY", "Session service is busy"],
  ["FRAME_TOO_LARGE", "Session response exceeds limit"],
  ["OPERATION_FAILED", "Session operation failed"],
  ["TIMEOUT", "Session request timed out"],
  ["DISCONNECTED", "Session transport disconnected"],
  ["UNSUPPORTED_ACTION", "Unsupported session action"],
  ["UNSUPPORTED_OPERATION", "Unsupported session operation"],
  ["INVALID_RESPONSE", "Invalid session response"],
  ["REMOTE_ERROR", "Session service reported an error"],
]);

function reject(message) {
  throw new ProtocolError("INVALID_REQUEST", message);
}

function validateInput(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    !OPERATIONS.has(input.operation)
  ) {
    reject("Unsupported session operation");
  }

  const request = validateRequest({
    version: 1,
    id: randomUUID(),
    operation: input.operation,
    params: input.params ?? {},
  });

  if (
    request.operation === "session.run" &&
    ["click", "fill"].includes(request.params.action) &&
    !request.params.ref
  ) {
    reject("Semantic reference required");
  }

  return request;
}

function failure(error) {
  const code = ERROR_MESSAGES.has(error?.code)
    ? error.code
    : "SERVICE_UNAVAILABLE";

  return {
    ok: false,
    error: {
      code,
      message: ERROR_MESSAGES.get(code) ?? "Session service unavailable",
    },
  };
}

export function createSessionHostBridge({
  path = "/tmp/orbrowser/prisma/sessions.sock",
  timeoutMs = 30000,
  client = createSessionClient({
    path,
    timeoutMs,
  }),
} = {}) {
  return async function dispatch(input) {
    try {
      const request = validateInput(input);

      const result = await client.request(request.operation, request.params);

      return {
        ok: true,
        result: result ?? null,
      };
    } catch (error) {
      return failure(error);
    }
  };
}
