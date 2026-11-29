import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { annotations } from "../core/schemas";
import type { createFileIntelligence } from "../core/file-intelligence/service";

export function registerFileTools(
  server: McpServer,
  service: ReturnType<typeof createFileIntelligence>,
) {
  for (const operation of [
    "dependencies",
    "dependents",
    "tests",
    "related",
  ] as const) {
    server.registerTool(
      "github_file_" + operation,
      {
        description:
          "Read file " +
          operation +
          " at an immutable revision; null means unavailable.",
        annotations,
        inputSchema: service.contextSchema.shape,
      },
      (input) => service.select(input, operation),
    );
  }
  server.registerTool(
    "github_file_history",
    {
      description: "Read file history and related GitHub evidence.",
      annotations,
      inputSchema: service.inputSchema,
    },
    service.history,
  );
  server.registerTool(
    "github_file_context",
    {
      description: "Read file context at an immutable revision.",
      annotations,
      inputSchema: service.contextSchema.shape,
    },
    (input) => service.context(input),
  );
  server.registerTool(
    "github_file_impact",
    {
      description:
        "Read potential affected files and tests; null means unavailable.",
      annotations,
      inputSchema: service.contextSchema.shape,
    },
    service.impact,
  );
}
