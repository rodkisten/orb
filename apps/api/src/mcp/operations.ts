import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  OperationCoordinator,
  operationResult,
  type OperationHandler,
} from "./operation-coordinator";

import { OperationJournal } from "./operation-journal";

import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

const operationId = z.string().regex(/^[a-z0-9_.:-]{1,128}$/i);

export const operationIdentitySchema = z
  .object({
    repository,
    operationId,
  })
  .strict();

export const operationStartSchema = operationIdentitySchema
  .extend({
    kind: z.string().regex(/^[a-z][a-z0-9_.-]{0,63}$/),
    input: z.record(z.string(), z.unknown()),
  })
  .strict();

export const operationWaitSchema = operationIdentitySchema
  .extend({
    timeoutMs: z.number().int().min(100).max(20000).default(10000),
  })
  .strict();

export const operationHistorySchema = z
  .object({
    repository,
    cursor: operationId.optional(),
    limit: z.number().int().min(1).max(100).default(50),
  })
  .strict();

export const operationEventsSchema = operationIdentitySchema
  .extend({
    after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0),
    limit: z.number().int().min(1).max(200).default(100),
  })
  .strict();

export function operationError(error: unknown): string {
  const message = error instanceof Error ? error.message : "";

  return /^OPERATION_[A-Z0-9_]{1,80}$/.test(message)
    ? message
    : "OPERATION_UNAVAILABLE";
}

export function registerOperations(
  server: McpServer,
  env: McpEnv,
  handlers: ReadonlyMap<string, OperationHandler> = new Map(),
) {
  const db = (
    env as McpEnv & {
      ORB_DB?: D1Database;
    }
  ).ORB_DB;

  const journal = db ? new OperationJournal(db) : null;

  const coordinator = journal
    ? new OperationCoordinator(journal, handlers)
    : null;

  function register<S extends z.ZodRawShape>(
    name: string,
    description: string,
    schema: z.ZodObject<S>,
    write: boolean,
    execute: (
      input: z.output<z.ZodObject<S>>,
      journal: OperationJournal,
      coordinator: OperationCoordinator,
    ) => Promise<unknown>,
  ) {
    server.registerTool(
      name,
      {
        description,
        inputSchema: schema.shape as z.ZodRawShape,
        annotations: write ? writeAnnotations : annotations,
      },
      async (input: unknown) => {
        const parsed = schema.safeParse(input);

        if (!parsed.success) {
          return reply({ error: "OPERATION_INVALID_INPUT" }, true);
        }

        const body = parsed.data;

        const scope = z.object({ repository }).safeParse(body);

        if (!scope.success || !repositoryAllowed(env, scope.data.repository)) {
          return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);
        }

        if (!journal || !coordinator) {
          return reply({ error: "OPERATION_UNCONFIGURED" }, true);
        }

        try {
          return reply(await execute(body, journal, coordinator));
        } catch (error) {
          return reply({ error: operationError(error) }, true);
        }
      },
    );
  }

  register(
    "operation_start",
    "Persist an authorized operation with an immutable identity. Does not imply execution or completion.",
    operationStartSchema,
    true,
    async (body, _journal, coordinator) => {
      return coordinator.start({
        repository: body.repository,
        id: body.operationId,
        kind: body.kind,
        input: body.input,
      });
    },
  );

  register(
    "operation_status",
    "Read persistent operation status and reconcile expired leases without replaying execution.",
    operationIdentitySchema,
    false,
    async (body, _journal, coordinator) =>
      coordinator.status(body.repository, body.operationId),
  );

  register(
    "operation_wait",
    "Poll persistent operation state until it stops running or the bounded deadline expires. Never starts execution.",
    operationWaitSchema,
    false,
    async (body, _journal, coordinator) => {
      const deadline = Date.now() + body.timeoutMs;

      let result = await coordinator.status(body.repository, body.operationId);

      while (
        ["queued", "running"].includes(result.status) &&
        Date.now() < deadline
      ) {
        await new Promise<void>((resolve) =>
          setTimeout(
            resolve,
            Math.min(500, Math.max(0, deadline - Date.now())),
          ),
        );

        result = await coordinator.status(body.repository, body.operationId);
      }

      return result;
    },
  );

  register(
    "operation_resume",
    "Resume a confirmed operation or advance an already queued operation through its authorized handler.",
    operationIdentitySchema,
    true,
    async (body, _journal, coordinator) => {
      const current = await coordinator.status(
        body.repository,
        body.operationId,
      );

      if (
        current.status === "running" ||
        current.status === "succeeded" ||
        current.status === "cancelled"
      ) {
        return current;
      }

      if (current.status !== "queued") {
        await coordinator.resume(body.repository, body.operationId);
      }

      return coordinator.advance(body.repository, body.operationId);
    },
  );

  register(
    "operation_pause",
    "Request cooperative pause. A request alone does not prove execution stopped.",
    operationIdentitySchema,
    true,
    async (body, _journal, coordinator) =>
      coordinator.control(body.repository, body.operationId, "pause"),
  );

  register(
    "operation_cancel",
    "Request cooperative cancellation without claiming unconfirmed cancellation.",
    operationIdentitySchema,
    true,
    async (body, _journal, coordinator) =>
      coordinator.control(body.repository, body.operationId, "cancel"),
  );

  register(
    "operation_retry",
    "Retry only a confirmed retryable failure. Ambiguous outcomes require reconciliation.",
    operationIdentitySchema,
    true,
    async (body, _journal, coordinator) => {
      await coordinator.retry(body.repository, body.operationId);

      return coordinator.advance(body.repository, body.operationId);
    },
  );

  register(
    "operation_history",
    "List repository-scoped persistent operations with stable cursor pagination.",
    operationHistorySchema,
    false,
    async (body, journal) => {
      const result = await journal.history(
        body.repository,
        body.cursor,
        body.limit,
      );

      return {
        operations: result.rows.map(operationResult),
        nextCursor: result.nextCursor,
      };
    },
  );

  register(
    "operation_evidence",
    "Read persisted operation evidence without exposing input or lease credentials.",
    operationIdentitySchema,
    false,
    async (body, journal) => {
      const row = await journal.require(body.repository, body.operationId);

      const result = operationResult(row);

      return {
        operationId: result.operationId,
        traceId: result.traceId,
        status: result.status,
        evidence: result.evidence,
      };
    },
  );

  register(
    "operation_events",
    "Read incremental operation lifecycle events using a stable sequence cursor.",
    operationEventsSchema,
    false,
    async (body, journal) => {
      await journal.require(body.repository, body.operationId);

      return journal.events(
        body.repository,
        body.operationId,
        body.after,
        body.limit,
      );
    },
  );
}
