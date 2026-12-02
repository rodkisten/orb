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
  const { tools } = await client.listTools();
  const names = new Set(tools.map((tool) => tool.name));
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
