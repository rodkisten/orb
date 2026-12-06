import { timingSafeEqual } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { createVpsRuntime } from "./runtime";
import { registerFileTools } from "./file-tools";

export function createMcpHandler(
  runtime: Awaited<ReturnType<typeof createVpsRuntime>>,
  bearer: string,
) {
  if (Buffer.byteLength(bearer) < 32)
    throw new Error("MCP bearer must be at least 32 bytes");
  const expected = Buffer.from("Bearer " + bearer);
  return async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET")
      return Response.json({ status: "ok" });
    if (path !== "/mcp") return new Response(null, { status: 404 });
    const actual = Buffer.from(request.headers.get("authorization") ?? "");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
      return new Response(null, {
        status: 401,
        headers: { "WWW-Authenticate": "Bearer" },
      });
    if (request.method !== "POST")
      return new Response(null, { status: 405, headers: { Allow: "POST" } });
    return runtime.pulse.withTrace(async () => {
      const server = new McpServer({ name: "orb-vps", version: "0.1.0" });
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const started = performance.now();
      let status: number | null = null;
      try {
        registerFileTools(server, runtime.fileIntelligence);
        await server.connect(transport);
        const response = await transport.handleRequest(request);
        status = response.status;
        // Buffer the JSON response before closing the per-request server.
        return new Response(await response.arrayBuffer(), {
          status: response.status,
          headers: response.headers,
        });
      } finally {
        runtime.pulse.record("mcp.transport", started, status);
        await server.close();
      }
    });
  };
}
