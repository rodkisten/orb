import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { annotations, writeAnnotations, type McpEnv } from "./shared";

import {
  historyIndex,
  sessionAction,
  sessionBatch,
  sessionId,
  snapshotVersion,
} from "./prisma-session-schema";

import { createPrismaSessionTransport } from "./prisma-session-transport";

import { registerSessionLifecycle } from "./prisma-session-lifecycle";

export function registerPrismaSessions(server: McpServer, env: McpEnv) {
  const call = createPrismaSessionTransport(env);

  registerSessionLifecycle(server, call);
  server.registerTool(
    "prisma_contract_registry_summary",
    {
      description:
        "Read the persistent sanitized GraphQL contract registry summary.",
      inputSchema: {},
      annotations,
    },
    async () => call("network.contracts.summary"),
  );
  server.registerTool(
    "prisma_contract_registry_page",
    {
      description:
        "Read a bounded page of retained GraphQL contract versions and observation counts.",
      inputSchema: { index: z.number().int().min(0).max(9999).default(0) },
      annotations,
    },
    async (input) => call("network.contracts.page", input),
  );
  const contractIdentity = {
    operation: z.string().regex(/^[A-Za-z_]\w{0,99}$/),
    method: z.enum(["GET", "POST"]).default("GET"),
  };
  const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
  server.registerTool(
    "prisma_contract_registry_history",
    {
      description:
        "Read chronological retained GraphQL contract transitions for an operation, including revisits and schema availability.",
      inputSchema: {
        ...contractIdentity,
        index: z.number().int().min(0).max(9999).default(0),
      },
      annotations,
    },
    async (input) => call("network.contracts.history", input),
  );
  server.registerTool(
    "prisma_contract_registry_diff",
    {
      description:
        "Compare two retained sanitized GraphQL contract fingerprints for the same operation and method.",
      inputSchema: { ...contractIdentity, from: fingerprint, to: fingerprint },
      annotations,
    },
    async (input) => call("network.contracts.diff", input),
  );
  server.registerTool(
    "prisma_network_get",
    {
      description:
        "Read a sanitized captured entry as paginated JSON text. Concatenate chunks before parsing.",
      inputSchema: {
        captureId: sessionId,
        index: z.number().int().min(0).default(0),
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(32000).default(32000),
      },
      annotations,
    },
    async (input) => call("network.get", input),
  );
  server.registerTool(
    "prisma_network_start",
    {
      description:
        "Passively capture sanitized GraphQL contracts on a session tab. Prefer sessionId; tabId is a legacy escape hatch.",
      inputSchema: {
        sessionId: sessionId.optional(),
        tabId: z
          .string()
          .regex(/^[a-zA-Z0-9_-]{1,128}$/)
          .optional(),
        operations: z.array(z.string().max(80)).max(100).default([]),
        ttlMs: z.number().int().min(1000).max(900000).default(60000),
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId: sid, tabId, ...rest }) => {
      if ((sid === undefined) === (tabId === undefined))
        throw new Error("Provide exactly one of sessionId or tabId");
      return call("network.start", {
        ...(sid ? { sessionId: sid } : { tabId }),
        ...rest,
      });
    },
  );
  server.registerTool(
    "prisma_network_list",
    {
      description: "Read sanitized captured GraphQL responses.",
      inputSchema: {
        captureId: sessionId,
        offset: z.number().int().min(0).default(0),
        limit: z.number().int().min(1).max(20).default(1),
      },
      annotations,
    },
    async (input) => call("network.list", input),
  );
  server.registerTool(
    "prisma_network_stop",
    {
      description: "stop a GraphQL capture.",
      inputSchema: { captureId: sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("network.stop", input),
  );
  server.registerTool(
    "prisma_network_status",
    {
      description: "status a GraphQL capture.",
      inputSchema: { captureId: sessionId },
      annotations: annotations,
    },
    async (input) => call("network.status", input),
  );
  server.registerTool(
    "prisma_network_clear",
    {
      description: "clear a GraphQL capture.",
      inputSchema: { captureId: sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("network.clear", input),
  );

  server.registerTool(
    "prisma_session_run",
    {
      description:
        "Execute one action in an owned persistent tab. Click and fill require a fresh semantic reference and snapshot token. Capture another snapshot after mutations.",
      inputSchema: {
        sessionId,
        step: sessionAction,
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, step }) =>
      call("session.run", {
        sessionId,
        ...step,
      }),
  );

  server.registerTool(
    "prisma_session_batch",
    {
      description:
        "Run a bounded (max 32) ordered batch of navigation/wait/scroll/activate/snapshot steps in one session lock. Click/fill are not allowed here; snapshot then run them individually.",
      inputSchema: sessionBatch,
      annotations: writeAnnotations,
    },
    async ({ sessionId, steps }) => call("session.batch", { sessionId, steps }),
  );

  server.registerTool(
    "prisma_session_snapshot",
    {
      description:
        "Capture a versioned semantic snapshot with element references and a fresh action token.",
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("session.snapshot", input),
  );

  server.registerTool(
    "prisma_session_history",
    {
      description:
        "Read paginated structural snapshot history. Private scalar values are not persisted.",
      inputSchema: {
        sessionId,
        index: historyIndex.default(0),
      },
      annotations,
    },
    async (input) => call("session.history", input),
  );

  server.registerTool(
    "prisma_session_diff",
    {
      description:
        "Compare two retained structural snapshot versions belonging to the same session.",
      inputSchema: {
        sessionId,
        from: snapshotVersion,
        to: snapshotVersion,
      },
      annotations,
    },
    async (input) => call("session.diff", input),
  );
}
