import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { annotations, writeAnnotations, reply, type McpEnv } from "./shared";

export function registerHostAgent(server: McpServer, env: McpEnv) {
  const config = env as McpEnv & {
    ORB_HOST_AGENT_URL?: string;
    ORB_HOST_AGENT_TOKEN?: string;
    ORB_HOST_AGENT_ACCESS_ID?: string;
    ORB_HOST_AGENT_ACCESS_SECRET?: string;
  };

  async function call(path: string, body?: unknown) {
    try {
      const base = new URL(config.ORB_HOST_AGENT_URL ?? "");
      if (
        base.protocol !== "https:" ||
        base.username ||
        base.password ||
        !config.ORB_HOST_AGENT_TOKEN
      )
        return reply({ error: "Host Agent not configured" }, true);

      const headers = new Headers({
        Authorization: "Bearer " + config.ORB_HOST_AGENT_TOKEN,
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

  const id = z.string().uuid();
  const project = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/);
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
}
