type Tool = {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
};

function group(name: string): string {
  if (name.startsWith("github_")) {
    const domain = name.split("_")[1] ?? "other";
    return "GitHub · " + domain.charAt(0).toUpperCase() + domain.slice(1);
  }
  if (name.startsWith("host_")) return "Host Agent";
  const domain = name.split("_")[0] ?? "other";
  return domain.charAt(0).toUpperCase() + domain.slice(1);
}

function exampleFor(schema: Record<string, unknown>, key = ""): unknown {
  if ("example" in schema) return schema.example;
  if ("default" in schema) return schema.default;
  if ("const" in schema) return schema.const;
  if (Array.isArray(schema.enum)) return schema.enum[0];
  if (
    schema.type === "object" &&
    schema.properties &&
    typeof schema.properties === "object"
  ) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    return Object.fromEntries(
      Object.entries(schema.properties)
        .filter(
          ([name]) =>
            required.includes(name) ||
            ["repository", "ref", "branch", "path"].includes(name),
        )
        .flatMap(([name, value]) => {
          if (!value || typeof value !== "object") return [];
          const example = exampleFor(value as Record<string, unknown>, name);
          return example === undefined ? [] : [[name, example]];
        }),
    );
  }
  if (schema.type === "string") {
    if (key === "repository") return "rodkisten/orb";
    if (key === "ref" || key === "branch") return "main";
    if (key === "path") return "package.json";
    if (schema.format === "uuid") return "00000000-0000-4000-8000-000000000000";
  }
  return undefined;
}

export function mcpOpenApi(tools: Tool[]) {
  const paths = Object.fromEntries(tools.map((tool) => [
    "/mcp/tools/" + tool.name,
    { post: {
      operationId: tool.name,
      summary: tool.name,
      description: tool.description,
      tags: [group(tool.name)],
      security: [{ bearer: [] }, {}],
      requestBody: {
        required: true,
        content: { "application/json": { schema: tool.inputSchema, example: exampleFor(tool.inputSchema) } },
      },
      responses: {
        "200": { description: "Native JSON tool result", content: { "application/json": { schema: {} } } },
        "404": { description: "Resource not found" },
        "422": { description: "Tool execution failed" },
        "502": { description: "Upstream protocol error" },
        "400": { description: "Invalid JSON arguments" },
        "401": { description: "Unauthorized" },
      },
    } },
  ]));
  return {
    openapi: "3.1.0",
    info: {
      title: "Orb API Reference",
      version: "0.2.0",
      description: "Live tool catalog. Send tool arguments directly. Calls use the same MCP validation and authorization. Authenticate using your Access session or bearer token.",
    },
    servers: [{ url: "/" }],
    tags: [...new Set(tools.map((tool) => group(tool.name)))].sort().map((name) => ({ name })),
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    },
    paths,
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
