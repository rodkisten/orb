import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { requestService } from "../../../../core/transport/service-http";
import { annotations, writeAnnotations, reply, type McpEnv } from "./shared";

const ref = z.number().int().min(1).max(200);

const step = z.discriminatedUnion("action", [
  z.object({ action: z.literal("tabs") }),
  z.object({ action: z.literal("open") }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("snapshot") }),
  z.object({
    action: z.literal("navigate"),
    url: z.string().url().max(4096),
  }),
  z.object({
    action: z.literal("click"),
    ref,
  }),
  z.object({
    action: z.literal("fill"),
    ref,
    text: z.string().max(4096),
  }),
  z.object({
    action: z.literal("press"),
    ref,
    key: z.enum([
      "Enter",
      "Escape",
      "Tab",
      "ArrowDown",
      "ArrowUp",
      "Backspace",
    ]),
  }),
  z.object({
    action: z.literal("scroll"),
    deltaY: z.number().min(-4096).max(4096),
  }),
  z.object({
    action: z.literal("wait"),
    ms: z.number().int().min(0).max(3000),
  }),
]);

export function registerPrisma(server: McpServer, env: McpEnv) {
  const config = env as McpEnv & {
    ORB_HOST_AGENT_URL?: string;
    ORB_HOST_AGENT_TOKEN?: string;
    ORB_HOST_AGENT_ACCESS_ID?: string;
    ORB_HOST_AGENT_ACCESS_SECRET?: string;
  };

  const credentials = {
    url: config.ORB_HOST_AGENT_URL,
    token: config.ORB_HOST_AGENT_TOKEN,
    accessId: config.ORB_HOST_AGENT_ACCESS_ID,
    accessSecret: config.ORB_HOST_AGENT_ACCESS_SECRET,
  };

  async function call(path: string, body?: unknown) {
    try {
      const response = await requestService(credentials, path, body, 10000);

      if (!response?.ok) {
        return reply(
          {
            error: "Prisma request failed",
            status: response?.status ?? null,
          },
          true,
        );
      }

      return reply(await response.json());
    } catch {
      return reply(
        {
          error: "Prisma transport unavailable",
        },
        true,
      );
    }
  }

  const id = z.string().uuid();

  server.registerTool(
    "prisma_health",
    {
      description: "Check Prisma executor availability.",
      inputSchema: {},
      annotations,
    },
    async () => call("/prisma/health"),
  );

  server.registerTool(
    "prisma_tabs",
    {
      description:
        "Queue read-only discovery of Chrome tabs. Poll prisma_status for results.",
      inputSchema: {},
      annotations: writeAnnotations,
    },
    async () =>
      call("/prisma/jobs", {
        steps: [{ action: "tabs" }],
      }),
  );

  server.registerTool(
    "prisma_run",
    {
      description:
        "Queue up to 24 browser actions in a temporary automation tab. Element references belong to the current batch and snapshot. Existing user tabs are not modified.",
      inputSchema: {
        steps: z.array(step).min(1).max(24),
      },
      annotations: writeAnnotations,
    },
    async (input) => call("/prisma/jobs", input),
  );

  server.registerTool(
    "prisma_status",
    {
      description: "Read Prisma job state and result.",
      inputSchema: { id },
      annotations,
    },
    async ({ id }) => call("/prisma/jobs/" + id),
  );

  server.registerTool(
    "prisma_logs",
    {
      description: "Read paginated Prisma job logs.",
      inputSchema: {
        id,
        after: z.number().int().min(0).default(0),
      },
      annotations,
    },
    async ({ id, after }) => call(`/prisma/jobs/${id}/logs?after=${after}`),
  );

  server.registerTool(
    "prisma_cancel",
    {
      description: "Cancel a queued or running Prisma job.",
      inputSchema: { id },
      annotations: writeAnnotations,
    },
    async ({ id }) => call(`/prisma/jobs/${id}/cancel`, {}),
  );
}
