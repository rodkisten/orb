import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

export function registerRunner(server: McpServer, env: McpEnv) {
  const config = env as McpEnv & {
    ORB_RUNNER_URL?: string;
    ORB_RUNNER_TOKEN?: string;
    ORB_RUNNER_ACCESS_ID?: string;
    ORB_RUNNER_ACCESS_SECRET?: string;
  };

  async function call(path: string, body?: unknown) {
    try {
      const base = new URL(config.ORB_RUNNER_URL ?? "");
      if (
        base.protocol !== "https:" ||
        base.username ||
        base.password ||
        !config.ORB_RUNNER_TOKEN
      )
        return reply({ error: "Runner not configured" }, true);

      const headers = new Headers({
        Authorization: "Bearer " + config.ORB_RUNNER_TOKEN,
        "Content-Type": "application/json",
      });
      if (config.ORB_RUNNER_ACCESS_ID && config.ORB_RUNNER_ACCESS_SECRET) {
        headers.set("CF-Access-Client-Id", config.ORB_RUNNER_ACCESS_ID);
        headers.set(
          "CF-Access-Client-Secret",
          config.ORB_RUNNER_ACCESS_SECRET,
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
          { error: "Runner request failed", status: response.status },
          true,
        );
      return reply(await response.json());
    } catch {
      return reply({ error: "Runner unavailable" }, true);
    }
  }

  const id = z.string().uuid();

  server.registerTool(
    "runner_info",
    {
      description: "Read the installed Runner release identity and concurrency",
      inputSchema: {},
      annotations,
    },
    async () => call("/info"),
  );

  server.registerTool(
    "runner_submit",
    {
      description: "Queue an isolated task for an immutable commit",
      inputSchema: {
        repository,
        sha: z.string().regex(/^[a-f0-9]{40}$/),
        task: z.enum([
          "test",
          "build",
          "typecheck",
          "format",
          "rust-check",
          "rust-test",
          "rust-build",
          "rust-format",
          "python-test",
          "python-check",
          "python-format",
          "npm-test",
          "npm-build",
          "npm-typecheck",
          "npm-format",
        ]),
      },
      annotations: writeAnnotations,
    },
    async (input) =>
      repositoryAllowed(env, input.repository)
        ? call("/jobs", input)
        : reply({ error: "Repository not allowed" }, true),
  );

  server.registerTool(
    "runner_status",
    { description: "Read runner job status", inputSchema: { id }, annotations },
    async ({ id }) => call("/jobs/" + id),
  );

  server.registerTool(
    "runner_logs",
    {
      description: "Read cursor-paginated runner logs",
      inputSchema: { id, after: z.number().int().min(0).default(0) },
      annotations,
    },
    async ({ id, after }) => call("/jobs/" + id + "/logs?after=" + after),
  );

  server.registerTool(
    "runner_cancel",
    {
      description: "Cancel a runner job",
      inputSchema: { id },
      annotations: writeAnnotations,
    },
    async ({ id }) => call("/jobs/" + id + "/cancel", {}),
  );
}
