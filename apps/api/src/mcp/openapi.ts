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
  const paths = Object.fromEntries(
    tools.map((tool) => [
      "/mcp/tools/" + tool.name,
      {
        post: {
          operationId: tool.name,
          summary: tool.name,
          description: tool.description,
          tags: [group(tool.name)],
          security: [{ bearer: [] }, {}],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: tool.inputSchema,
                example: exampleFor(tool.inputSchema),
              },
            },
          },
          responses: {
            "200": {
              description: "Native JSON tool result",
              content: { "application/json": { schema: {} } },
            },
            "404": { description: "Resource not found" },
            "422": { description: "Tool execution failed" },
            "502": { description: "Upstream protocol error" },
            "400": { description: "Invalid JSON arguments" },
            "401": { description: "Unauthorized" },
          },
        },
      },
    ]),
  );
  return {
    openapi: "3.1.0",
    info: {
      title: "Orb API Reference",
      version: "0.2.0",
      description:
        "Live tool catalog. Send tool arguments directly. Calls use the same MCP validation and authorization. Authenticate using your Access session or bearer token.",
    },
    servers: [{ url: "/" }],
    tags: [...new Set(tools.map((tool) => group(tool.name)))]
      .sort()
      .map((name) => ({ name })),
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    },
    paths,
  };
}

export function mcpDocs() {
  return new Response(
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Orb API Reference</title>
<style>
body{margin:0;font-family:system-ui,sans-serif} .orb-preferences{display:flex;align-items:center;justify-content:flex-end;gap:12px;flex-wrap:wrap;padding:8px 16px;background:#18181b;color:#fafafa;border-bottom:1px solid #3f3f46} .orb-preferences label{display:flex;align-items:center;gap:6px;font-size:13px} .orb-preferences select{font:inherit;font-size:16px;color:inherit;background:#27272a;border:1px solid #52525b;border-radius:6px;padding:5px 8px} @media(max-width:480px){.orb-preferences{justify-content:space-between;gap:6px;padding:8px}}
</style></head>
<body><div class="orb-preferences"><label>Theme <select id="orb-theme"><option value="purple">Purple</option><option value="default">Default</option><option value="alternate">Alternate</option><option value="moon">Moon</option><option value="deepSpace">Deep Space</option><option value="bluePlanet">Blue Planet</option><option value="saturn">Saturn</option><option value="kepler">Kepler</option><option value="mars">Mars</option><option value="laserwave">Laserwave</option><option value="solarized">Solarized</option><option value="elysiajs">Elysia</option></select></label><label>Appearance <select id="orb-mode"><option value="system">System</option><option value="dark">Dark</option><option value="light">Light</option></select></label></div><div id="app"></div>
<script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.69.2"></script>
<script>
const theme=document.getElementById('orb-theme'),mode=document.getElementById('orb-mode');
const params=new URLSearchParams(location.search);
function preference(control,key,fallback){let saved;try{saved=localStorage.getItem(key)}catch{}const value=params.get(control===theme?'theme':'mode')||saved||fallback;control.value=Array.from(control.options).some(o=>o.value===value)?value:fallback;}
preference(theme,'orb.docs.theme','purple');preference(mode,'orb.docs.mode','dark');
function change(){try{localStorage.setItem('orb.docs.theme',theme.value);localStorage.setItem('orb.docs.mode',mode.value)}catch{}const url=new URL(location.href);url.searchParams.set('theme',theme.value);url.searchParams.set('mode',mode.value);location.replace(url.href);}
theme.addEventListener('change',change);mode.addEventListener('change',change);
Scalar.createApiReference('#app',{url:'/mcp/openapi.json',theme:theme.value,darkMode:mode.value==='system'?matchMedia('(prefers-color-scheme: dark)').matches:mode.value==='dark',hideDarkModeToggle:true,hideClientButton:true,agent:{disabled:true}})
</script>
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
