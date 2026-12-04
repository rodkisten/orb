import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpOpenApi, mcpDocs } from "../src/mcp/openapi.ts";

test("each MCP tool has its own operation and exact input schema", () => {
  const inputSchema = {
    type: "object",
    properties: { id: { type: "string" } },
    required: ["id"],
  };
  const spec = mcpOpenApi([
    { name: "runner_status", inputSchema },
    { name: "host_info", inputSchema: { type: "object" } },
    { name: "github_commit_batch", inputSchema: { type: "object" } },
  ]);
  assert.deepEqual(Object.keys(spec.paths), [
    "/mcp/tools/runner_status",
    "/mcp/tools/host_info",
    "/mcp/tools/github_commit_batch",
  ]);
  const operation = spec.paths["/mcp/tools/runner_status"].post;
  assert.equal(operation.operationId, "runner_status");
  assert.deepEqual(operation.tags, ["Runner"]);
  assert.deepEqual(
    operation.requestBody.content["application/json"].schema,
    inputSchema,
  );
  assert.deepEqual(spec.paths["/mcp/tools/host_info"].post.tags, [
    "Host Agent",
  ]);
  assert.deepEqual(spec.paths["/mcp/tools/github_commit_batch"].post.tags, [
    "GitHub · Commit",
  ]);
});

test("Scalar points to the protected MCP schema", async () => {
  const response = mcpDocs();
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(await response.text(), /\/mcp\/openapi\.json/);
});
