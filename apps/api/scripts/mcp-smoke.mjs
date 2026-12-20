import { isDeepStrictEqual } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const requiredEnv = [
  "ORB_DISPATCH_TOKEN",
  "CF_ACCESS_CLIENT_ID",
  "CF_ACCESS_CLIENT_SECRET",
];

for (const key of requiredEnv) {
  if (!process.env[key])
    throw new Error("Missing MCP smoke credential: " + key);
}

const requiredTools = [
  "runner_info",
  "runner_submit",
  "runner_submit_ref",
  "runner_status",
  "runner_logs",
  "runner_cancel",
  "host_info",
  "host_run",
  "host_status",
  "host_logs",
  "host_cancel",
  "host_exec",
  "host_exec_list",
  "host_exec_status",
  "host_exec_logs",
  "host_exec_cancel",
];

const client = new Client(
  { name: "orb-production-smoke", version: "1.0.0" },
  { capabilities: {} },
);

const transport = new StreamableHTTPClientTransport(
  new URL(process.env.ORB_MCP_URL ?? "https://api.orb.migos.club/mcp"),
  {
    requestInit: {
      redirect: "error",
      headers: {
        Authorization: "Bearer " + process.env.ORB_DISPATCH_TOKEN,
        "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
      },
    },
  },
);

try {
  await client.connect(transport);
  const tools = [];
  const seenCursors = new Set();
  let cursor;

  do {
    const page = await client.listTools(cursor ? { cursor } : {});
    tools.push(...page.tools);
    cursor = page.nextCursor;
    if (cursor && seenCursors.has(cursor))
      throw new Error("Repeated MCP catalog cursor");
    if (cursor) seenCursors.add(cursor);
  } while (cursor);
  const names = new Set(tools.map((tool) => tool.name));
  const base = new URL(
    process.env.ORB_MCP_URL ?? "https://api.orb.migos.club/mcp",
  );
  const docsHeaders = {
    Authorization: "Bearer " + process.env.ORB_DISPATCH_TOKEN,
    "CF-Access-Client-Id": process.env.CF_ACCESS_CLIENT_ID,
    "CF-Access-Client-Secret": process.env.CF_ACCESS_CLIENT_SECRET,
  };
  const [docs, schema] = await Promise.all(
    ["/mcp/docs", "/mcp/openapi.json"].map((path) =>
      fetch(new URL(path, base), { headers: docsHeaders, redirect: "error" }),
    ),
  );
  if (!docs.ok || !(await docs.text()).includes("Scalar.createApiReference")) {
    throw new Error("Scalar reference unavailable: " + docs.status);
  }
  if (!schema.ok) throw new Error("MCP OpenAPI unavailable: " + schema.status);
  const spec = await schema.json();
  const documented = new Set(
    Object.entries(spec.paths).map(([path, operation]) => {
      const name = operation.post?.operationId;
      if (path !== "/mcp/tools/" + name)
        throw new Error("Invalid tool route: " + path);
      return name;
    }),
  );
  for (const tool of tools) {
    const operation = spec.paths["/mcp/tools/" + tool.name]?.post;
    if (
      !operation?.tags?.length ||
      !isDeepStrictEqual(
        operation.requestBody.content["application/json"].schema,
        tool.inputSchema,
      )
    ) {
      throw new Error("Invalid documented schema: " + tool.name);
    }
  }
  if (
    documented.size !== names.size ||
    [...names].some((name) => !documented.has(name))
  ) {
    throw new Error("MCP OpenAPI catalog does not match registered tools");
  }
  console.log("Scalar catalog verified:", documented.size, "tools");
  const route = new URL("/mcp/tools/runner_status", base);
  const anonymous = await fetch(route, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  if (![302, 303, 401, 403].includes(anonymous.status))
    throw new Error("Anonymous tool route not protected: " + anonymous.status);
  const rest = await fetch(route, {
    method: "POST",
    redirect: "error",
    headers: { ...docsHeaders, "content-type": "application/json" },
    body: JSON.stringify({ id: "00000000-0000-4000-8000-000000000000" }),
  });
  const restPayload = await rest.json();
  if (
    rest.status !== 404 ||
    restPayload.status !== 404 ||
    "jsonrpc" in restPayload
  )
    throw new Error("REST tool routing probe failed");
  console.log("REST tool route authorization and routing verified");

  const missing = requiredTools.filter((name) => !names.has(name));
  if (missing.length) {
    throw new Error("Missing MCP tools: " + missing.join(", "));
  }

  const probe = await client.callTool({
    name: "runner_status",
    arguments: { id: "00000000-0000-4000-8000-000000000000" },
  });
  const text = probe.content?.find((part) => part.type === "text")?.text;
  const payload = text ? JSON.parse(text) : null;
  if (!probe.isError || payload?.status !== 404) {
    throw new Error("Runner routing probe did not return controlled 404");
  }

  console.log(
    JSON.stringify({
      tools: requiredTools,
      runnerStatusProbe: 404,
      server: client.getServerVersion?.(),
    }),
  );
} finally {
  await client.close().catch(() => {});
}
