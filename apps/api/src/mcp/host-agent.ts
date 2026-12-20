import { registerPrisma } from "./prisma";
import { registerPrismaSessions } from "./prisma-session-tools";
import { requestService } from "../../../../core/transport/service-http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { hostRecipe } from "./job-schemas";
import { annotations, writeAnnotations, reply, type McpEnv } from "./shared";
import { validateHostExecArgv } from "../../../../packages/host-agent/src/exec-policy.mjs";

function createHostAgentTransport(env: McpEnv) {
  const config = env as McpEnv & {
    ORB_HOST_AGENT_URL?: string;
    ORB_HOST_AGENT_TOKEN?: string;
    ORB_HOST_AGENT_EXEC_TOKEN?: string;
    ORB_HOST_AGENT_ACCESS_ID?: string;
    ORB_HOST_AGENT_ACCESS_SECRET?: string;
  };

  async function callWithToken(
    path: string,
    body: unknown | undefined,
    bearerToken: string | undefined,
    missingError: string,
  ) {
    const operation = path.split("?")[0];
    const method = body === undefined ? "GET" : "POST";
    try {
      const response = await requestService(
        {
          url: config.ORB_HOST_AGENT_URL,
          token: bearerToken,
          accessId: config.ORB_HOST_AGENT_ACCESS_ID,
          accessSecret: config.ORB_HOST_AGENT_ACCESS_SECRET,
        },
        path,
        body,
        10000,
      );
      if (!response) return reply({ error: missingError }, true);
      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const data =
          payload && typeof payload === "object"
            ? (payload as Record<string, unknown>)
            : {};
        // Never forward arbitrary upstream text, which may contain secrets.
        const known = new Set([
          "Invalid input",
          "Project not allowed",
          "Recipe not allowed",
          "Invalid checkout mode",
          "Administrative recipes require synced mode",
          "Invalid execution request",
          "Payload too large",
          "Unauthorized",
          "Not found",
          "Method not allowed",
          "Provisioning unavailable",
        ]);
        const detail = [data.message, data.error].find(
          (value): value is string =>
            typeof value === "string" && known.has(value),
        );
        return reply(
          {
            error: detail ?? "Host Agent request failed",
            status: response.status,
            operation,
            method,
            hint:
              detail === "Project not allowed" ||
              detail === "Recipe not allowed"
                ? "Check registered projects, recipes and runtime SHA using host_info."
                : "Check Host Agent service logs and connectivity.",
          },
          true,
        );
      }
      return reply(await response.json());
    } catch (error) {
      return reply(
        {
          error:
            error instanceof Error &&
            ["TimeoutError", "AbortError"].includes(error.name)
              ? "Host Agent request timed out"
              : "Host Agent transport or response failure",
          operation,
          method,
          hint: "Check Host Agent health, tunnel connectivity and response format.",
        },
        true,
      );
    }
  }

  const call = (path: string, body?: unknown) =>
    callWithToken(
      path,
      body,
      config.ORB_HOST_AGENT_TOKEN,
      "Host Agent not configured",
    );

  const callExec = (path: string, body?: unknown) =>
    callWithToken(
      path,
      body,
      config.ORB_HOST_AGENT_EXEC_TOKEN,
      "Host exec not configured",
    );

  return { call, callExec };
}

type HostAgentTransport = ReturnType<typeof createHostAgentTransport>;

function registerHostRecipeTools(
  server: McpServer,
  { call }: HostAgentTransport,
) {
  const id = z.string().uuid();

  const project = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);

  const recipe = hostRecipe;

  server.registerTool(
    "host_info",
    {
      description: "Read trusted Host Agent projects and recipes",
      inputSchema: {},
      annotations,
    },
    async () => call("/info"),
  );

  server.registerTool(
    "host_self_update_status",
    {
      description:
        "Read the running runtime SHA and persistent self-update outcome across restarts",
      inputSchema: {},
      annotations,
    },
    async () => call("/self-update/status"),
  );

  server.registerTool(
    "host_run",
    {
      description:
        "Queue an allowlisted trusted recipe in a real VPS checkout outside Docker",
      inputSchema: {
        project,
        recipe,
        mode: z.enum(["local", "synced"]).default("synced"),
      },
      annotations: writeAnnotations,
    },
    async (input) => call("/jobs", input),
  );

  server.registerTool(
    "host_status",
    {
      description: "Read Host Agent job status and verified release metadata",
      inputSchema: { id },
      annotations,
    },
    async ({ id }) => call("/jobs/" + id),
  );

  server.registerTool(
    "host_logs",
    {
      description: "Read cursor-paginated Host Agent logs",
      inputSchema: { id, after: z.number().int().min(0).default(0) },
      annotations,
    },
    async ({ id, after }) => call("/jobs/" + id + "/logs?after=" + after),
  );

  server.registerTool(
    "host_cancel",
    {
      description: "Cancel a queued or running Host Agent job",
      inputSchema: { id },
      annotations: writeAnnotations,
    },
    async ({ id }) => call("/jobs/" + id + "/cancel", {}),
  );
}

function registerHostExecTools(
  server: McpServer,
  { callExec }: HostAgentTransport,
) {
  const id = z.string().uuid();

  const project = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);

  const execArg = z
    .string()
    .min(1)
    .max(2048)
    .refine((value) => !value.includes("\\0"), "NUL bytes are not allowed");

  const execArgv = z
    .array(execArg)
    .min(1)
    .max(64)
    .refine(
      validateHostExecArgv,
      "Executable or arguments are not allowlisted",
    );

  server.registerTool(
    "host_exec",
    {
      description:
        "Execute an allowlisted command directly in a trusted project checkout on the VPS without syncing Git",
      inputSchema: {
        project,
        argv: execArgv,
        timeoutMs: z.number().int().min(100).max(600000).default(60000),
      },
      annotations: writeAnnotations,
    },
    async ({ project, argv, timeoutMs }) =>
      callExec("/v1/exec", {
        project,
        argv,
        runtime: "host",
        timeoutMs,
      }),
  );

  server.registerTool(
    "host_exec_list",
    {
      description: "List recent direct Host Agent exec jobs",
      inputSchema: {},
      annotations,
    },
    async () => callExec("/v1/jobs"),
  );

  server.registerTool(
    "host_exec_status",
    {
      description: "Read direct Host Agent exec job status",
      inputSchema: { id },
      annotations,
    },
    async ({ id }) => callExec("/v1/jobs/" + id),
  );

  server.registerTool(
    "host_exec_logs",
    {
      description: "Read cursor-paginated direct Host Agent exec logs",
      inputSchema: { id, after: z.number().int().min(0).default(0) },
      annotations,
    },
    async ({ id, after }) =>
      callExec("/v1/jobs/" + id + "/logs?after=" + after),
  );

  server.registerTool(
    "host_exec_cancel",
    {
      description: "Cancel a queued or running direct Host Agent exec job",
      inputSchema: { id },
      annotations: writeAnnotations,
    },
    async ({ id }) => callExec("/v1/jobs/" + id + "/cancel", {}),
  );
}

export function registerHostAgent(server: McpServer, env: McpEnv) {
  const transport = createHostAgentTransport(env);

  registerPrisma(server, env);
  registerPrismaSessions(server, env);

  registerHostRecipeTools(server, transport);
  registerHostExecTools(server, transport);
}
