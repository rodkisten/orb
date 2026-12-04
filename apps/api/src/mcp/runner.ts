import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { githubToken } from "../github-auth";
import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./github-client";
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
        headers.set("CF-Access-Client-Secret", config.ORB_RUNNER_ACCESS_SECRET);
      }

      const response = await fetch(new URL(path, base).toString(), {
        method: body === undefined ? "GET" : "POST",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: "manual",
        signal: AbortSignal.timeout(10000),
      });
      const context = {
        method: body === undefined ? "GET" : "POST",
        endpoint: path,
        status: response.status,
        requestId: response.headers.get("x-request-id"),
        cfRay: response.headers.get("cf-ray"),
      };
      if (!response.ok) {
        // Never forward arbitrary HTML, headers or credential-bearing response bodies.
        const upstream = (await response.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;
        const redact = (value: unknown) => {
          if (typeof value !== "string") return undefined;
          let safe = value;
          for (const secret of [
            config.ORB_RUNNER_TOKEN,
            config.ORB_RUNNER_ACCESS_ID,
            config.ORB_RUNNER_ACCESS_SECRET,
          ]) {
            if (secret) safe = safe.split(secret).join("[REDACTED]");
          }
          return safe
            .replace(/Bearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
            .slice(0, 2000);
        };
        return reply(
          {
            error:
              redact(upstream?.error) ??
              redact(upstream?.message) ??
              "Runner request failed",
            code: redact(upstream?.code) ?? "runner_http_error",
            detail: redact(upstream?.detail) ?? redact(upstream?.message),
            ...context,
            input: path === "/jobs" ? body : undefined,
          },
          true,
        );
      }
      const payload = await response.json().catch(() => undefined);
      if (payload === undefined)
        return reply(
          {
            error: "Runner returned invalid JSON",
            code: "runner_invalid_response",
            ...context,
          },
          true,
        );
      return reply(payload);
    } catch (error) {
      const timeout =
        error instanceof Error &&
        ["TimeoutError", "AbortError"].includes(error.name);
      return reply(
        {
          error: timeout ? "Runner request timed out" : "Runner unavailable",
          code: timeout ? "runner_timeout" : "runner_transport_error",
          endpoint: path,
          method: body === undefined ? "GET" : "POST",
        },
        true,
      );
    }
  }

  const id = z.string().uuid();
  const branchRef = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_./-]+$/);
  const runnerTask = z.enum([
    "git-status",
    "git-head",
    "git-log",
    "git-diff",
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
    "affected-typecheck",
    "affected-test",
  ]);

  async function resolveBranchSha(repo: string, ref: string) {
    const token = await githubToken(env);
    const path =
      "/git/ref/heads/" + ref.split("/").map(encodeURIComponent).join("/");
    const response = await githubFetch(githubRepositoryUrl(repo) + path, {
      headers: githubHeaders(token),
      signal: githubTimeout(15000),
    });
    if (!response.ok)
      throw new Error("GitHub ref lookup failed (" + response.status + ")");
    const value = (await response.json()) as {
      object?: { sha?: string };
    };
    const sha = value.object?.sha;
    if (!sha || !/^[a-f0-9]{40}$/.test(sha))
      throw new Error("GitHub ref returned invalid SHA");
    return sha;
  }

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
        task: runnerTask,
      },
      annotations: writeAnnotations,
    },
    async (input) =>
      repositoryAllowed(env, input.repository)
        ? call("/jobs", input)
        : reply({ error: "Repository not allowed" }, true),
  );

  server.registerTool(
    "runner_submit_ref",
    {
      description:
        "Resolve an allowlisted GitHub branch to its current immutable SHA and queue an isolated Runner task at that exact commit",
      inputSchema: {
        repository,
        ref: branchRef.default("main"),
        task: runnerTask,
      },
      annotations: writeAnnotations,
    },
    async ({ repository: repo, ref, task }) => {
      if (!repositoryAllowed(env, repo))
        return reply({ error: "Repository not allowed" }, true);
      try {
        const sha = await resolveBranchSha(repo, ref);
        return call("/jobs", { repository: repo, sha, task });
      } catch (error) {
        return reply(
          {
            error:
              error instanceof Error
                ? error.message
                : "Unable to resolve runner ref",
          },
          true,
        );
      }
    },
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
