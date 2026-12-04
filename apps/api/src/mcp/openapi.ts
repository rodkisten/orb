type Tool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
};

export function mcpOpenApi(tools: Tool[]) {
  const variants = tools.map((tool) => ({
    title: tool.name,
    description: tool.description,
    type: "object",
    required: ["jsonrpc", "id", "method", "params"],
    properties: {
      jsonrpc: { const: "2.0" },
      id: { type: "integer", example: 1 },
      method: { const: "tools/call" },
      params: {
        type: "object",
        required: ["name", "arguments"],
        properties: {
          name: { const: tool.name },
          arguments: tool.inputSchema,
        },
      },
    },
  }));
  return {
    openapi: "3.1.0",
    info: {
      title: "Orb MCP API",
      version: "0.1.0",
      description:
        "Live MCP tool catalog. All tools use POST /mcp (JSON-RPC 2.0). Calls retain their normal authorization, validation and side effects.",
    },
    servers: [{ url: "/" }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    },
    paths: {
      "/mcp": {
        post: {
          operationId: "mcp",
          summary: "Call an MCP tool",
          description: tools
            .map(
              (tool) => "- **" + tool.name + "** — " + (tool.description ?? ""),
            )
            .join("\n"),
          security: [{ bearer: [] }],
          parameters: [
            {
              name: "Accept",
              in: "header",
              required: true,
              schema: {
                type: "string",
                default: "application/json, text/event-stream",
              },
            },
          ],
          requestBody: {
            required: true,
            content: { "application/json": { schema: { oneOf: variants } } },
          },
          responses: {
            "200": {
              description:
                "JSON-RPC result or error (tool failures may be returned in result.isError).",
            },
            "401": { description: "Unauthorized" },
          },
        },
      },
    },
  };
}

export function mcpDocs() {
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orb MCP API</title></head>
<body><div id="app"></div>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.69.2"></script>
<script>Scalar.createApiReference('#app',{url:'/mcp/openapi.json',theme:'purple',darkMode:true,hideClientButton:true,agent:{disabled:true}})</script>
</body></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    },
  );
}
