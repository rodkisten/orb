import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { annotations, writeAnnotations } from "./shared";

import { sessionId } from "./prisma-session-schema";

import type { createPrismaSessionTransport } from "./prisma-session-transport";

type Call = ReturnType<typeof createPrismaSessionTransport>;

export function registerSessionLifecycle(server: McpServer, call: Call) {
  server.registerTool(
    "prisma_session_health",
    {
      description: "Check persistent Prisma session service availability.",
      inputSchema: {},
      annotations,
    },
    async () => call("health"),
  );

  server.registerTool(
    "prisma_session_create",
    {
      description:
        "Create an owned persistent browser tab. Reuse its sessionId across subsequent tool calls.",
      inputSchema: {},
      annotations: writeAnnotations,
    },
    async () => call("session.create"),
  );

  server.registerTool(
    "prisma_session_list",
    {
      description: "List active automation-owned browser sessions.",
      inputSchema: {},
      annotations,
    },
    async () => call("session.list"),
  );

  server.registerTool(
    "prisma_session_status",
    {
      description: "Read persistent session state and expiration.",
      inputSchema: { sessionId },
      annotations,
    },
    async (input) => call("session.status", input),
  );

  server.registerTool(
    "prisma_session_close",
    {
      description: "Close an automation-owned session and its browser tab.",
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("session.close", input),
  );

  registerOwnershipTools(server, call);

  server.registerTool(
    "prisma_session_takeover",
    {
      description:
        "Release automation ownership while preserving the browser tab for manual interaction.",
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("session.takeover", input),
  );
}

function registerOwnershipTools(server: McpServer, call: Call) {
  server.registerTool(
    "prisma_session_pause",
    {
      description:
        "Drain automation and hand the same browser tab to the user.",
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("session.pause", input),
  );

  server.registerTool(
    "prisma_session_resume",
    {
      description:
        "Explicitly resume automation on a manually controlled tab. Capture a fresh snapshot afterwards.",
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call("session.resume", input),
  );
}
