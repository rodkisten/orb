import { requestService } from "../../../../core/transport/service-http";
import { reply, type McpEnv } from "./shared";

type SessionOperation =
  | "health"
  | "session.create"
  | "session.list"
  | "session.status"
  | "session.run"
  | "session.batch"
  | "session.snapshot"
  | "session.history"
  | "session.diff"
  | "session.close"
  | "session.takeover"
  | "session.pause"
  | "session.resume"
  | "network.start"
  | "network.stop"
  | "network.status"
  | "network.list"
  | "network.get"
  | "network.clear"
  | "network.contracts.summary"
  | "network.contracts.page"
  | "network.contracts.history"
  | "network.contracts.diff";

type HostConfig = McpEnv & {
  ORB_HOST_AGENT_URL?: string;
  ORB_HOST_AGENT_TOKEN?: string;
  ORB_HOST_AGENT_ACCESS_ID?: string;
  ORB_HOST_AGENT_ACCESS_SECRET?: string;
};

type SessionEnvelope = {
  ok: boolean;
  result?: unknown;
  error?: {
    code: string;
    message: string;
  };
};

function isEnvelope(input: unknown): input is SessionEnvelope {
  return (
    typeof input === "object" &&
    input !== null &&
    "ok" in input &&
    typeof input.ok === "boolean"
  );
}

function transportError(code: string, status: number | null = null) {
  return reply(
    {
      error: {
        code,
        message: "Prisma session request failed",
      },
      status,
    },
    true,
  );
}

export function createPrismaSessionTransport(env: McpEnv) {
  const config = env as HostConfig;

  const credentials = {
    url: config.ORB_HOST_AGENT_URL,
    token: config.ORB_HOST_AGENT_TOKEN,
    accessId: config.ORB_HOST_AGENT_ACCESS_ID,
    accessSecret: config.ORB_HOST_AGENT_ACCESS_SECRET,
  };

  return async function call(
    operation: SessionOperation,
    params: Record<string, unknown> = {},
  ) {
    try {
      const response = await requestService(
        credentials,
        "/prisma/sessions",
        { operation, params },
        35000,
      );

      if (!response) {
        return transportError("SERVICE_UNAVAILABLE");
      }

      const input: unknown = await response.json();

      if (!isEnvelope(input)) {
        return transportError("INVALID_RESPONSE", response.status);
      }

      if (!response.ok || !input.ok) {
        return reply(
          {
            error: input.error ?? {
              code: "OPERATION_FAILED",
              message: "Prisma session operation failed",
            },
            status: response.status,
          },
          true,
        );
      }

      return reply(input.result ?? null);
    } catch {
      return transportError("TRANSPORT_UNAVAILABLE");
    }
  };
}
