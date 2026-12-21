import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  requestService,
  type ServiceCredentials,
} from "../../../../core/transport/service-http";
import { operationDigest } from "./commit-journal";
import { flowDeliveryPolicy } from "../flow-delivery";
import { commitBatchSchema } from "./commit-batch-schema";
import {
  annotations,
  writeAnnotations,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

const repo = commitBatchSchema.shape.repository;
const operationId = commitBatchSchema.shape.operationId.unwrap();
const identity = z.object({ repository: repo, operationId }).strict();
const runId = z.string().uuid();
const submit = commitBatchSchema
  .omit({
    allowDefaultBranch: true,
    resumePrepared: true,
    recoverCommitSha: true,
  })
  .extend({
    operationId,
    files: commitBatchSchema.shape.files.element
      .strict()
      .array()
      .min(1)
      .max(50),
    dryRun: z.boolean().default(true),
    deploy: z.boolean().default(false),
    allowSafeRebase: z.boolean().default(false),
    deadlineSeconds: z.number().int().min(30).max(3600).default(1800),
  })
  .strict();
const accepted = z.object({
  workflowRunId: runId,
  operationId,
  accepted: z.literal(true),
});
const status = z.object({
  workflowRunId: runId,
  status: z.enum([
    "QUEUED",
    "RUNNING",
    "COMPLETED",
    "FAILED",
    "CANCELLED",
    "PENDING",
  ]),
  terminal: z.boolean(),
});

type Row = {
  repository: string;
  operation_id: string;
  digest: string;
  run_id: string | null;
  created_at: number;
};

type FlowEnv = McpEnv & {
  ORB_DB?: D1Database;
  ORB_FLOW_DELIVERY_POLICY?: string;
  ORB_FLOW_CONTROL_URL?: string;
  ORB_FLOW_CONTROL_TOKEN?: string;
  ORB_FLOW_CONTROL_ACCESS_ID?: string;
  ORB_FLOW_CONTROL_ACCESS_SECRET?: string;
};

export function registerFlow(server: McpServer, env: FlowEnv) {
  const db = env.ORB_DB;
  const credentials: ServiceCredentials = {
    url: env.ORB_FLOW_CONTROL_URL,
    token: env.ORB_FLOW_CONTROL_TOKEN,
    accessId: env.ORB_FLOW_CONTROL_ACCESS_ID,
    accessSecret: env.ORB_FLOW_CONTROL_ACCESS_SECRET,
  };

  async function call(
    path: string,
    body?: unknown,
    timeoutMs = 15000,
  ): Promise<unknown> {
    if (!credentials.url || !credentials.token || credentials.token.length < 32)
      throw new Error("FLOW_UNCONFIGURED");

    const response = await requestService(credentials, path, body, timeoutMs);

    if (!response?.ok) throw new Error("FLOW_UPSTREAM_UNAVAILABLE");

    const reader = response.body?.getReader();

    if (!reader) throw new Error("FLOW_INVALID_RESPONSE");

    const decoder = new TextDecoder();

    let size = 0;
    let value = "";

    try {
      while (true) {
        const chunk = await reader.read();

        if (chunk.done) break;

        size += chunk.value.byteLength;

        if (size > 65536) {
          await reader.cancel();

          throw new Error("FLOW_RESPONSE_LIMIT");
        }

        value += decoder.decode(chunk.value, { stream: true });
      }

      return JSON.parse(value + decoder.decode());
    } finally {
      reader.releaseLock();
    }
  }

  function denied(code: string) {
    return reply({ code }, true);
  }

  async function row(input: z.infer<typeof identity>): Promise<Row | null> {
    return db!
      .prepare("SELECT * FROM flow_runs WHERE repository=? AND operation_id=?")
      .bind(input.repository.toLowerCase(), input.operationId)
      .first<Row>();
  }

  async function guard(input: z.infer<typeof identity>) {
    if (!db || !repositoryAllowed(env, input.repository)) return null;

    return row(input);
  }

  server.registerTool(
    "flow_submit",
    {
      description:
        "Submit a durable commit workflow. Requires a stable operationId; dry-run by default. Deployment requires an explicitly configured observation-only delivery policy.",
      inputSchema: submit.shape,
      annotations: writeAnnotations,
    },
    async (raw) => {
      const parsed = submit.safeParse(raw);

      if (!parsed.success) return denied("FLOW_INVALID_INPUT");

      const input = {
        ...parsed.data,
        repository: parsed.data.repository.toLowerCase(),
      };

      if (!db || !repositoryAllowed(env, input.repository))
        return denied("FLOW_UNAVAILABLE");

      if (
        input.deploy &&
        !input.dryRun &&
        !(await flowDeliveryPolicy(
          env.ORB_FLOW_DELIVERY_POLICY,
          input.repository,
          input.branch,
        ))
      )
        return denied("FLOW_DEPLOY_POLICY_REQUIRED");

      if (
        !credentials.url ||
        !credentials.token ||
        credentials.token.length < 32
      )
        return denied("FLOW_UNCONFIGURED");

      if (new TextEncoder().encode(JSON.stringify(input)).length > 65536)
        return denied("FLOW_PAYLOAD_TOO_LARGE");

      try {
        const digest = await operationDigest([input]);
        const existing = await row(input);

        if (existing) {
          if (existing.digest !== digest)
            return denied("FLOW_OPERATION_CONFLICT");

          if (!existing.run_id) return denied("FLOW_SUBMISSION_UNCONFIRMED");

          return reply({
            workflowRunId: existing.run_id,
            operationId: input.operationId,
            accepted: true,
          });
        }

        const claim = await db
          .prepare(
            "INSERT INTO flow_runs(repository,operation_id,digest,created_at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
          )
          .bind(input.repository, input.operationId, digest, Date.now())
          .run();

        if (claim.meta.changes !== 1)
          return denied("FLOW_SUBMISSION_UNCONFIRMED");
        // Never retry an ambiguous submit: the engine may already have accepted it.
        const result = accepted.parse(await call("/flow/submit", input));

        if (result.operationId !== input.operationId)
          return denied("FLOW_SUBMISSION_UNCONFIRMED");

        const saved = await db
          .prepare(
            "UPDATE flow_runs SET run_id=? WHERE repository=? AND operation_id=? AND digest=? AND run_id IS NULL",
          )
          .bind(
            result.workflowRunId,
            input.repository,
            input.operationId,
            digest,
          )
          .run();

        if (saved.meta.changes !== 1)
          return denied("FLOW_SUBMISSION_UNCONFIRMED");

        return reply(result);
      } catch {
        return denied("FLOW_SUBMISSION_UNCONFIRMED");
      }
    },
  );

  async function observe(input: z.infer<typeof identity>, timeoutMs = 15000) {
    const found = await guard(input);

    if (!found) return denied("FLOW_OPERATION_NOT_FOUND");

    if (!found.run_id) return denied("FLOW_SUBMISSION_UNCONFIRMED");

    const result = status.parse(
      await call("/flow/status/" + found.run_id, undefined, timeoutMs),
    );

    if (result.workflowRunId !== found.run_id)
      return denied("FLOW_STATUS_MISMATCH");

    const terminal = ["COMPLETED", "FAILED", "CANCELLED"].includes(
      result.status,
    );

    if (result.terminal !== terminal) return denied("FLOW_STATUS_MISMATCH");

    return reply({ ...result, operationId: input.operationId });
  }

  server.registerTool(
    "flow_status",
    {
      description: "Read one repository-scoped Flow operation.",
      inputSchema: identity.shape,
      annotations,
    },
    async (input) => {
      try {
        return await observe(input);
      } catch {
        return denied("FLOW_STATUS_UNAVAILABLE");
      }
    },
  );

  server.registerTool(
    "flow_wait",
    {
      description:
        "Wait briefly for a tracked operation; returns the latest status after at most ten seconds of polling.",
      inputSchema: {
        ...identity.shape,
        timeoutMs: z.number().int().min(1000).max(10000).default(5000),
      },
      annotations,
    },
    async ({ timeoutMs, ...input }) => {
      try {
        const deadline = Date.now() + timeoutMs;

        while (true) {
          const result = await observe(
            input,
            Math.max(1, deadline - Date.now()),
          );

          if (
            result.isError ||
            JSON.parse(result.content[0]!.text).terminal ||
            Date.now() + 500 >= deadline
          )
            return result;

          await new Promise((resolve) => setTimeout(resolve, 500));
        }
      } catch {
        return denied("FLOW_STATUS_UNAVAILABLE");
      }
    },
  );

  server.registerTool(
    "flow_cancel",
    {
      description: "Cancel a tracked Flow operation without retrying it.",
      inputSchema: identity.shape,
      annotations: writeAnnotations,
    },
    async (input) => {
      try {
        const found = await guard(input);

        if (!found?.run_id) return denied("FLOW_OPERATION_NOT_FOUND");

        const result = z
          .object({ workflowRunId: runId, canceled: z.literal(true) })
          .parse(await call("/flow/cancel", { workflowRunId: found.run_id }));

        if (result.workflowRunId !== found.run_id)
          return denied("FLOW_STATUS_MISMATCH");

        return reply(result);
      } catch {
        return denied("FLOW_CANCEL_UNCONFIRMED");
      }
    },
  );

  server.registerTool(
    "flow_list",
    {
      description:
        "List tracked Flow operations for one authorized repository without exposing commit bodies or engine payloads.",
      inputSchema: {
        repository: repo,
        limit: z.number().int().min(1).max(50).default(20),
      },
      annotations,
    },
    async ({ repository, limit }) => {
      if (!db || !repositoryAllowed(env, repository))
        return denied("FLOW_UNAVAILABLE");

      try {
        const result = await db
          .prepare(
            "SELECT operation_id,run_id,created_at FROM flow_runs WHERE repository=? ORDER BY created_at DESC,operation_id LIMIT ?",
          )
          .bind(repository.toLowerCase(), limit)
          .all<Omit<Row, "digest" | "repository">>();

        return reply({ operations: result.results });
      } catch {
        return denied("FLOW_LIST_UNAVAILABLE");
      }
    },
  );

  server.registerTool(
    "flow_diagnose",
    {
      description:
        "Inspect tracked submission disposition and journal metadata without exposing intent or automatically replaying uncertain operations.",
      inputSchema: identity.shape,
      annotations,
    },
    async (input) => {
      try {
        const found = await guard(input);

        if (!found) return denied("FLOW_OPERATION_NOT_FOUND");

        if (!found.run_id)
          return reply({
            operationId: found.operation_id,
            state: "submission_unconfirmed",
            createdAt: found.created_at,
            reconciliationRequired: true,
            retrySafe: false,
          });

        return reply({
          operationId: found.operation_id,
          workflowRunId: found.run_id,
          state: "tracked",
          createdAt: found.created_at,
          reconciliationRequired: false,
        });
      } catch {
        return denied("FLOW_DIAGNOSIS_UNAVAILABLE");
      }
    },
  );

  server.registerTool(
    "flow_health",
    {
      description: "Check bounded Flow control-plane availability.",
      inputSchema: {},
      annotations,
    },
    async () => {
      try {
        return reply(
          z.object({ ok: z.literal(true) }).parse(await call("/health")),
        );
      } catch (error) {
        const code = error instanceof Error ? error.message : '';

        switch (code) {
          case 'FLOW_UNCONFIGURED':
          case 'FLOW_UPSTREAM_UNAVAILABLE':
          case 'FLOW_INVALID_RESPONSE':
          case 'FLOW_RESPONSE_LIMIT':
            return denied(code);
          default:
            return denied('FLOW_UNAVAILABLE');
        }
      }
    },
  );
}
