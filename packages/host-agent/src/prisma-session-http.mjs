import { createSessionHostBridge } from "./prisma-transport/session-host-bridge.mjs";

const MAX_BODY = 32 * 1024;
const BODY_TIMEOUT = 10000;

const dispatchSession = createSessionHostBridge({
  path:
    process.env.ORB_PRISMA_SESSION_SOCKET ||
    `${process.env.HOME}/.local/state/prisma-selkies/sessions/sessions.sock`,
});

class RequestError extends Error {
  constructor(status, code, message) {
    super(message);

    this.status = status;
    this.code = code;
  }
}

function failure(reply, status, code, message) {
  return reply(status, {
    ok: false,
    error: { code, message },
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    const timer = setTimeout(() => {
      finish(
        new RequestError(
          408,
          "REQUEST_TIMEOUT",
          "Request body deadline exceeded",
        ),
      );
    }, BODY_TIMEOUT);

    timer.unref();

    function cleanup() {
      clearTimeout(timer);

      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
      req.off("aborted", onError);
    }

    function finish(error, value) {
      cleanup();

      if (error) {
        req.resume();
        reject(error);
      } else {
        resolve(value);
      }
    }

    function onData(chunk) {
      const bytes = Buffer.from(chunk);

      size += bytes.length;

      if (size > MAX_BODY) {
        finish(
          new RequestError(
            413,
            "FRAME_TOO_LARGE",
            "Request body exceeds limit",
          ),
        );

        return;
      }

      chunks.push(bytes);
    }

    function onEnd() {
      try {
        finish(null, JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        finish(
          new RequestError(400, "INVALID_REQUEST", "Invalid JSON request"),
        );
      }
    }

    function onError() {
      finish(
        new RequestError(400, "INVALID_REQUEST", "Request body interrupted"),
      );
    }

    req.on("data", onData);
    req.once("end", onEnd);
    req.once("error", onError);
    req.once("aborted", onError);
  });
}

function statusFor(result) {
  if (result.ok) return 200;

  switch (result.error?.code) {
    case "INVALID_REQUEST":
      return 400;

    case "FRAME_TOO_LARGE":
      return 413;

    case "STALE_REFERENCE":
    case "SESSION_MANUAL":
    case "SESSION_BUSY":
      return 409;

    case "SESSION_UNAVAILABLE":
      return 404;

    case "UNSUPPORTED_ACTION":
    case "UNSUPPORTED_OPERATION":
      return 400;

    case "SERVICE_BUSY":
      return 429;

    case "SERVICE_UNAVAILABLE":
    case "DISCONNECTED":
    case "REMOTE_ERROR":
      return 503;

    case "TIMEOUT":
      return 504;

    default:
      return 422;
  }
}

export async function handlePrismaSessionRequest(
  req,
  reply,
  { projects, dispatch = dispatchSession },
) {
  if (req.method !== "POST") {
    req.resume();

    return failure(reply, 405, "METHOD_NOT_ALLOWED", "POST required");
  }

  if (!projects.has("orb")) {
    req.resume();

    return failure(reply, 503, "SERVICE_UNAVAILABLE", "Prisma unavailable");
  }

  try {
    const input = await readBody(req);
    // Domain operations are only available on the permission-restricted local socket.
    if (
      typeof input?.operation === "string" &&
      input.operation.startsWith("mosaico.")
    ) {
      return failure(
        reply,
        403,
        "UNSUPPORTED_OPERATION",
        "Private domain operation",
      );
    }
    const result = await dispatch(input);

    return reply(statusFor(result), result);
  } catch (error) {
    if (error instanceof RequestError) {
      return failure(reply, error.status, error.code, error.message);
    }

    return failure(
      reply,
      503,
      "SERVICE_UNAVAILABLE",
      "Prisma session service unavailable",
    );
  }
}
