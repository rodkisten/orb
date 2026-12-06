import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DeliveryJournal } from "./delivery-journal";
import { DeliveryCoordinator } from "./delivery-coordinator";
import { isDeliveryTerminal } from "./delivery-state";
import { createWorktreeCommitHandler } from "./worktree-commit";
import { worktreeCommitSchema } from "./worktree-publication";
import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

export const deliveryStatusSchema = z
  .object({
    repository,
    operationId: worktreeCommitSchema.shape.operationId,
  })
  .strict();

export function deliveryError(error: unknown) {
  const message = error instanceof Error ? error.message : "";

  return /^DELIVERY_[A-Z0-9_]{1,80}$/.test(message)
    ? message
    : "DELIVERY_UNAVAILABLE";
}

export function registerDelivery(server: McpServer, env: McpEnv) {
  const db = (
    env as McpEnv & {
      ORB_DB?: D1Database;
    }
  ).ORB_DB;

  const journal = db ? new DeliveryJournal(db) : null;

  const coordinator = journal
    ? new DeliveryCoordinator(journal, createWorktreeCommitHandler(env))
    : null;

  async function advance(input: unknown, resume: boolean) {
    const parsed = worktreeCommitSchema.safeParse(input);

    if (!parsed.success)
      return reply({ error: "INVALID_DELIVERY_INPUT" }, true);

    const body = parsed.data;

    if (!repositoryAllowed(env, body.repository))
      return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);

    if (!journal || !coordinator)
      return reply({ error: "DELIVERY_UNCONFIGURED" }, true);

    try {
      if (resume && !(await journal.get(body.operationId, body.repository))) {
        return reply({ error: "DELIVERY_NOT_FOUND" }, true);
      }

      const result = await coordinator.advance(body);

      return reply(
        {
          ...result,
          terminal: result.delivery
            ? isDeliveryTerminal(result.delivery.state)
            : false,
        },
        result.delivery?.state === "failed",
      );
    } catch (error) {
      return reply(
        {
          error: deliveryError(error),
          outcomeConfirmed: false,
        },
        true,
      );
    }
  }

  server.registerTool(
    "delivery_start",
    {
      description:
        "Start persistent delivery from an immutable worktree snapshot. Reuse the same operationId and inputs when retrying. Publication is not CI or deployment success.",
      inputSchema: worktreeCommitSchema.shape,
      annotations: writeAnnotations,
    },
    async (input: unknown) => advance(input, false),
  );

  server.registerTool(
    "delivery_resume",
    {
      description:
        "Resume an existing delivery using exactly its original immutable inputs. Never creates a missing delivery.",
      inputSchema: worktreeCommitSchema.shape,
      annotations: writeAnnotations,
    },
    async (input: unknown) => advance(input, true),
  );

  server.registerTool(
    "delivery_status",
    {
      description:
        "Read persistent delivery state without advancing it or triggering external mutations.",
      inputSchema: deliveryStatusSchema.shape,
      annotations,
    },
    async (input: unknown) => {
      const parsed = deliveryStatusSchema.safeParse(input);

      if (!parsed.success)
        return reply({ error: "INVALID_DELIVERY_INPUT" }, true);

      const body = parsed.data;

      if (!repositoryAllowed(env, body.repository))
        return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);

      if (!journal) return reply({ error: "DELIVERY_UNCONFIGURED" }, true);

      try {
        const delivery = await journal.get(body.operationId, body.repository);

        if (!delivery) return reply({ error: "DELIVERY_NOT_FOUND" }, true);

        return reply({
          delivery,
          terminal: isDeliveryTerminal(delivery.state),
          publicationConfirmed: delivery.commit_sha !== null,
        });
      } catch (error) {
        return reply({ error: deliveryError(error) }, true);
      }
    },
  );
}
