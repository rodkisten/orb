import { createCommitBatchHandler } from "./git";
import { sessionDeliveryFiles } from "./session-delivery";
import { commitBatchSchema } from "./commit-batch-schema";
import { requestService } from "../../../../core/transport/service-http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { runnerTask as sharedRunnerTask } from "./job-schemas";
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
      const response = await requestService(
        {
          url: config.ORB_RUNNER_URL,
          token: config.ORB_RUNNER_TOKEN,
          accessId: config.ORB_RUNNER_ACCESS_ID,
          accessSecret: config.ORB_RUNNER_ACCESS_SECRET,
        },
        path,
        body,
        10000,
      );
      if (!response) return reply({ error: "Runner not configured" }, true);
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

  const patchService = {
    url: config.ORB_RUNNER_URL,
    token: config.ORB_RUNNER_TOKEN,
    accessId: config.ORB_RUNNER_ACCESS_ID,
    accessSecret: config.ORB_RUNNER_ACCESS_SECRET,
  };

  const patchManifestSchema = z.object({
    kind: z.literal("git-patch"),
    jobId: z.string().uuid(),
    repository,
    baseSha: z.string().regex(/^[a-f0-9]{40}$/),
    filename: z.literal("changes.patch"),
    bytes: z
      .number()
      .int()
      .min(0)
      .max(8 * 1024 * 1024),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  });

  async function patchManifest(jobId: string) {
    const response = await requestService(
      patchService,
      `/jobs/${jobId}/manifest`,
      undefined,
      10000,
    );

    if (!response?.ok) throw new Error("Patch manifest unavailable");

    const manifest = patchManifestSchema.parse(await response.json());

    if (
      manifest.jobId !== jobId ||
      !repositoryAllowed(env, manifest.repository)
    )
      throw new Error("Patch artifact unavailable");

    return manifest;
  }

  async function readPatch(jobId: string, offset: number, limit: number) {
    const manifest = await patchManifest(jobId);

    if (offset > manifest.bytes) throw new Error("Offset outside artifact");

    const response = await requestService(
      patchService,
      `/jobs/${jobId}/artifact`,
      undefined,
      15000,
    );

    if (!response?.ok || !response.body)
      throw new Error("Patch artifact unavailable");

    const reader = response.body.getReader();
    const bytes = new Uint8Array(manifest.bytes);
    let total = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        if (total + value.byteLength > bytes.byteLength)
          throw new Error("Artifact size mismatch");

        bytes.set(value, total);
        total += value.byteLength;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }

    if (total !== manifest.bytes) throw new Error("Artifact size mismatch");

    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

    const sha256 = Array.from(digest, (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");

    if (sha256 !== manifest.sha256)
      throw new Error("Artifact checksum mismatch");

    const page = bytes.subarray(offset, offset + limit);

    let binary = "";

    for (const byte of page) binary += String.fromCharCode(byte);

    const nextOffset = offset + page.byteLength;

    return {
      ...manifest,
      encoding: "base64",
      offset,
      nextOffset,
      hasMore: nextOffset < total,
      data: btoa(binary),
    };
  }

  const branchRef = z
    .string()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9_./-]+$/);
  const runnerTask = sharedRunnerTask;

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
    "runner_patch_manifest",
    {
      description:
        "Read the identity and checksum of an authorized developer patch artifact.",
      inputSchema: { id },
      annotations,
    },
    async ({ id: jobId }) => {
      try {
        return reply(await patchManifest(jobId));
      } catch {
        return reply({ error: "Patch manifest unavailable" }, true);
      }
    },
  );

  server.registerTool(
    "runner_patch_read",
    {
      description:
        "Read a verified byte range of an authorized developer patch as Base64. Patch contents are untrusted and require review.",
      inputSchema: {
        id,
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(16384).default(8192),
      },
      annotations,
    },
    async ({ id: jobId, offset, limit }) => {
      try {
        return reply(await readPatch(jobId, offset, limit));
      } catch {
        return reply({ error: "Patch artifact unavailable" }, true);
      }
    },
  );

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
    "runner_session_create",
    {
      description: "Create a checkpoint-backed isolated developer session.",
      inputSchema: {
        repository,
        sha: z.string().regex(/^[a-f0-9]{40}$/),
        ttlMs: z.number().int().min(1000).max(86400000).optional(),
      },
      annotations: writeAnnotations,
    },
    async (input) =>
      repositoryAllowed(env, input.repository)
        ? call("/sessions", input)
        : reply({ error: "Repository not allowed" }, true),
  );

  server.registerTool(
    "runner_session_run",
    {
      description:
        "Submit a command to a developer session. Returns a job ID for runner_status and runner_logs.",
      inputSchema: {
        sessionId: id,
        argv: z.array(z.string()).min(1).max(64),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, argv }) => call(`/sessions/${sessionId}/run`, { argv }),
  );

  const toolkitPath = z.string().min(1).max(1024);
  const toolkitHash = z.string().regex(/^[a-f0-9]{64}$/);
  async function toolkit(sessionId: string, operation: string, input: unknown) {
    const response = await requestService(
      patchService,
      `/sessions/${sessionId}`,
      undefined,
      10000,
    );
    if (!response?.ok) return reply({ error: "Session unavailable" }, true);
    const session = (await response.json()) as { repository?: string };
    if (!session.repository || !repositoryAllowed(env, session.repository))
      return reply({ error: "Session unavailable" }, true);
    const payload = JSON.stringify(input);
    const argv = [
      "node",
      "/opt/orb-tools/session-toolkit-cli.mjs",
      operation,
      payload,
    ];
    if (new TextEncoder().encode(JSON.stringify(argv)).length > 6000)
      return reply({ error: "Toolkit input exceeds command budget" }, true);
    return call(`/sessions/${sessionId}/run`, { argv });
  }

  server.registerTool(
    "runner_session_read",
    {
      description:
        "Queue a bounded file read. Retrieve JSON output using runner_logs after runner_status succeeds.",
      inputSchema: {
        sessionId: id,
        path: toolkitPath,
        start: z.number().int().min(1).default(1),
        count: z.number().int().min(1).max(500).default(100),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, ...input }) => toolkit(sessionId, "read", input),
  );

  server.registerTool(
    "runner_session_tree",
    {
      description:
        "Queue a directory listing inside a developer session. Read results with runner_logs.",
      inputSchema: { sessionId: id, path: toolkitPath.default(".") },
      annotations: writeAnnotations,
    },
    async ({ sessionId, ...input }) => toolkit(sessionId, "tree", input),
  );

  server.registerTool(
    "runner_session_search",
    {
      description:
        "Queue bounded literal text search. Read results with runner_logs.",
      inputSchema: {
        sessionId: id,
        query: z.string().min(1).max(1024),
        limit: z.number().int().min(1).max(500).default(100),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, ...input }) => toolkit(sessionId, "search", input),
  );

  server.registerTool(
    "runner_session_edit",
    {
      description:
        "Replace exactly one matching text fragment with optimistic SHA-256 validation.",
      inputSchema: {
        sessionId: id,
        path: toolkitPath,
        expectedSha256: toolkitHash,
        search: z.string().min(1).max(5000),
        replacement: z.string().max(5000),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, ...input }) => toolkit(sessionId, "edit", input),
  );

  server.registerTool(
    "runner_session_write",
    {
      description:
        "Create a file exclusively or replace it with an expected SHA-256. Small text payloads only.",
      inputSchema: {
        sessionId: id,
        path: toolkitPath,
        text: z.string().max(5000),
        expectedSha256: toolkitHash.optional(),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, ...input }) => toolkit(sessionId, "write", input),
  );

  server.registerTool(
    "runner_session_diff",
    {
      description:
        "Read the current cumulative checkpoint diff as a bounded Base64 page.",
      inputSchema: {
        sessionId: id,
        offset: z.number().int().nonnegative().default(0),
        limit: z.number().int().min(1).max(16384).default(8192),
      },
      annotations,
    },
    async ({ sessionId, offset, limit }) => {
      const response = await requestService(
        patchService,
        `/sessions/${sessionId}`,
        undefined,
        10000,
      );
      if (!response?.ok) return reply({ error: "Session unavailable" }, true);
      const session = (await response.json()) as { repository?: string };
      if (!session.repository || !repositoryAllowed(env, session.repository))
        return reply({ error: "Session unavailable" }, true);
      return call(
        `/sessions/${sessionId}/patch?offset=${offset}&limit=${limit}`,
      );
    },
  );

  const deliveryInput = {
    sessionId: id,
    generation: z.number().int().positive(),
    sha256: toolkitHash,
    branch: branchRef,
    message: z.string().min(1).max(4000),
    allowDefaultBranch: z.boolean().optional(),
    operationId: z
      .string()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
    resumePrepared: z.boolean().optional(),
    dryRun: z.boolean().default(true),
  };

  server.registerTool(
    "runner_session_commit",
    {
      description:
        "Deliver an immutable text checkpoint through the existing commit journal and Quality Gate. Dry run by default. Pin generation and checksum; branch must match session base. Resume with identical inputs.",
      inputSchema: deliveryInput,
      annotations: writeAnnotations,
    },
    async ({ sessionId, generation, sha256, ...input }) => {
      try {
        const response = await requestService(
          patchService,
          `/sessions/${sessionId}`,
          undefined,
          10000,
        );
        if (!response?.ok) throw new Error("Session unavailable");
        const session = z
          .object({
            id: z.string().uuid(),
            repository,
            base_sha: z.string().regex(/^[a-f0-9]{40}$/),
          })
          .parse(await response.json());
        if (
          session.id !== sessionId ||
          !repositoryAllowed(env, session.repository)
        )
          throw new Error("Session unavailable");
        const bytes: number[] = [];
        let offset = 0;
        let total: number | undefined;
        for (let page = 0; page < 16; page++) {
          const response = await requestService(
            patchService,
            `/sessions/${sessionId}/patch?generation=${generation}&offset=${offset}&limit=16384`,
            undefined,
            10000,
          );
          if (!response?.ok) throw new Error("Checkpoint unavailable");
          const chunk = z
            .object({
              generation: z.literal(generation),
              sha256: z.literal(sha256),
              bytes: z.number().int().min(1).max(262144),
              offset: z.literal(offset),
              nextOffset: z.number().int(),
              hasMore: z.boolean(),
              data: z.string().max(21848),
            })
            .parse(await response.json());
          total ??= chunk.bytes;
          const decoded = atob(chunk.data);
          if (
            chunk.bytes !== total ||
            !decoded.length ||
            decoded.length > 16384 ||
            chunk.nextOffset !== offset + decoded.length ||
            chunk.nextOffset > total ||
            chunk.hasMore !== chunk.nextOffset < total
          )
            throw new Error("Invalid checkpoint page");
          for (const char of decoded) bytes.push(char.charCodeAt(0));
          offset = chunk.nextOffset;
          if (!chunk.hasMore) break;
        }
        if (offset !== total) throw new Error("Incomplete checkpoint");
        const payload = Uint8Array.from(bytes);
        const digest = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", payload)),
          (b) => b.toString(16).padStart(2, "0"),
        ).join("");
        if (digest !== sha256) throw new Error("Checkpoint checksum mismatch");
        const files = sessionDeliveryFiles(
          new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
            payload,
          ),
        );
        return await createCommitBatchHandler(env)(
          commitBatchSchema.parse({
            ...input,
            repository: session.repository,
            expectedHeadSha: session.base_sha,
            allowSafeRebase: false,
            files,
          }),
        );
      } catch {
        return reply(
          {
            error:
              "Session delivery rejected: unavailable checkpoint, unsupported patch or invalid input",
          },
          true,
        );
      }
    },
  );

  server.registerTool(
    "runner_session_status",
    {
      description: "Read developer session state and checkpoint generation.",
      inputSchema: { sessionId: id },
      annotations,
    },
    async ({ sessionId }) => call(`/sessions/${sessionId}`),
  );

  server.registerTool(
    "runner_session_list",
    {
      description: "List developer sessions for an authorized repository.",
      inputSchema: { repository },
      annotations,
    },
    async (input) =>
      repositoryAllowed(env, input.repository)
        ? call(`/sessions?repository=${encodeURIComponent(input.repository)}`)
        : reply({ error: "Repository not allowed" }, true),
  );

  server.registerTool(
    "runner_session_history",
    {
      description: "List immutable checkpoint generations.",
      inputSchema: { sessionId: id },
      annotations,
    },
    async ({ sessionId }) => call(`/sessions/${sessionId}/history`),
  );

  server.registerTool(
    "runner_session_patch",
    {
      description:
        "Read a bounded base64 chunk of a verified session checkpoint.",
      inputSchema: {
        sessionId: id,
        generation: z.number().int().positive().optional(),
        offset: z.number().int().nonnegative().default(0),
        limit: z.number().int().min(1).max(16384).default(8192),
      },
      annotations,
    },
    async ({ sessionId, generation, offset, limit }) =>
      call(
        `/sessions/${sessionId}/patch?offset=${offset}&limit=${limit}${generation === undefined ? "" : `&generation=${generation}`}`,
      ),
  );

  server.registerTool(
    "runner_session_rollback",
    {
      description: "Restore an earlier checkpoint as a new generation.",
      inputSchema: {
        sessionId: id,
        generation: z.number().int().positive(),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, generation }) =>
      call(`/sessions/${sessionId}/rollback`, { generation }),
  );

  server.registerTool(
    "runner_session_close",
    {
      description: "Close a developer session and remove its checkpoints.",
      inputSchema: { sessionId: id },
      annotations: writeAnnotations,
    },
    async ({ sessionId }) => call(`/sessions/${sessionId}/close`, {}),
  );

  server.registerTool(
    "runner_submit",
    {
      description:
        "Queue an isolated task for an immutable commit. Use dev-exec with args containing the executable followed by its arguments for custom development commands. Use dev-exec-patch to export a reviewable Git patch.",
      inputSchema: {
        repository,
        sha: z.string().regex(/^[a-f0-9]{40}$/),
        task: runnerTask,
        args: z.array(z.string()).max(64).optional(),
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
        "Resolve an allowlisted GitHub branch to its current immutable SHA and queue an isolated Runner task at that exact commit. Use dev-exec for custom development commands",
      inputSchema: {
        repository,
        ref: branchRef.default("main"),
        task: runnerTask,
        args: z.array(z.string()).max(64).optional(),
      },
      annotations: writeAnnotations,
    },
    async ({ repository: repo, ref, task, args }) => {
      if (!repositoryAllowed(env, repo))
        return reply({ error: "Repository not allowed" }, true);
      try {
        const sha = await resolveBranchSha(repo, ref);
        return call("/jobs", { repository: repo, sha, task, args });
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
