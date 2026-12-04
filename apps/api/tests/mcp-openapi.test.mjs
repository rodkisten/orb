import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpOpenApi, mcpDocs } from "../src/mcp/openapi.ts";

test("MCP OpenAPI uses actual JSON-RPC path and exact registered input schemas", () => {
  const inputSchema = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  };
  const spec = mcpOpenApi([
    { name: "runner_status", inputSchema },
    { name: "host_info", inputSchema: { type: "object" } },
  ]);
  assert.deepEqual(Object.keys(spec.paths), ["/mcp"]);
  const variants =
    spec.paths["/mcp"].post.requestBody.content["application/json"].schema
      .oneOf;
  assert.equal(variants.length, 2);
  assert.equal(
    variants[0].properties.params.properties.name.const,
    "runner_status",
  );
  assert.deepEqual(
    variants[0].properties.params.properties.arguments,
    inputSchema,
  );
});

test("Scalar points to the protected MCP schema", async () => {
  const response = mcpDocs();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /\/mcp\/openapi\.json/);
});
