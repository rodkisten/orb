import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { annotations, writeAnnotations, reply, type McpEnv } from "./shared";
import { validateHostExecArgv } from "../../../../packages/host-agent/src/exec-policy.mjs";

export function registerHostAgent(server: McpServer, env: McpEnv) {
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
    try {
      const base = new URL(config.ORB_HOST_AGENT_URL ?? "");
      if (
        base.protocol !== "https:" ||
        base.username ||
        base.password ||
        !bearerToken
      )
        return reply({ error: missingError }, true);

      const headers = new Headers({
        Authorization: "Bearer " + bearerToken,
        "Content-Type": "application/json",
      });
      if (
        config.ORB_HOST_AGENT_ACCESS_ID &&
        config.ORB_HOST_AGENT_ACCESS_SECRET
      ) {
        headers.set("CF-Access-Client-Id", config.ORB_HOST_AGENT_ACCESS_ID);
        headers.set(
          "CF-Access-Client-Secret",
          config.ORB_HOST_AGENT_ACCESS_SECRET,
        );
      }

      const response = await fetch(new URL(path, base).toString(), {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok)
        return reply(
          { error: "Host Agent request failed", status: response.status },
          true,
        );
      return reply(await response.json());
    } catch {
      return reply({ error: "Host Agent unavailable" }, true);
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

  const id = z.string().uuid();
  const project = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
  const execArg = z
    .string()
    .min(1)
    .max(2048)
    .refine((value) => !value.includes("\0"), "NUL bytes are not allowed");
  const execArgv = z
    .array(execArg)
    .min(1)
    .max(64)
    .refine(
      validateHostExecArgv,
      "Executable or arguments are not allowlisted",
    );
  const recipe = z.enum([
    "update",
    "verify",
    "build",
    "typecheck",
    "prettier",
    "oxlint",
    "oxfmt",
    "oxformat",
    "cargo",
    "rust-test",
    "rust-check",
    "rust-clippy",
    "rust-format",
    "rust-build",
    "rust-verify",
    "go-test",
    "go-check",
    "go-format",
    "go-build",
    "node-test",
    "node-build",
    "node-typecheck",
    "python-test",
    "python-check",
    "python-format",
    "bash-check",
    "zsh-check",
    "css-check",
    "go",
    "npm",
    "pnpm",
    "self-update",
    "infisical-inspect",
    "browser-config",
    "browser-build",
    "browser-start",
    "browser-stop",
    "browser-restart",
    "browser-health",
    "browser-logs",
    "browser-metrics",
  ]);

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
