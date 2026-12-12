import { createServer } from 'node:http';
import { createVpsRuntime, environmentCredentials } from './runtime';
import { createMcpHandler } from './mcp-handler';
import { createLocalIndex } from './local-index.mjs';

import { vpsEnvironment } from './infisical';

import { captureNodeFailure, flushNodeTelemetry, initNodeTelemetry } from '@rodkisten/error-catcher/node';

initNodeTelemetry('orb-mcp', { RUSTRAK_DSN: process.env.RUSTRAK_MCP_DSN || process.env.RUSTRAK_DSN, ORB_RELEASE_SHA: process.env.ORB_RELEASE_SHA });
async function start() {
const config = await vpsEnvironment();
initNodeTelemetry('orb-mcp', { RUSTRAK_DSN: config.RUSTRAK_MCP_DSN || config.RUSTRAK_DSN, ORB_RELEASE_SHA: config.ORB_RELEASE_SHA });
const port = Number(config.ORB_VPS_PORT ?? '8788');
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid ORB_VPS_PORT');
const bearer = config.ORB_VPS_MCP_TOKEN ?? '';
const allowedRepositories = (config.ORB_CI_REPOSITORIES ?? '')
  .split(',')
  .map((value) => value.trim())
  .filter(Boolean);
let index: ReturnType<typeof createLocalIndex>;
const runtime = await createVpsRuntime({
  credentials: environmentCredentials(config),
  policy: { ORB_CI_REPOSITORIES: config.ORB_CI_REPOSITORIES },
  index: (input) => index(input),
});
if (runtime.authMode() === 'unconfigured') {
  const missing = [
    'ORB_GITHUB_APP_ID',
    'ORB_GITHUB_APP_INSTALLATION_ID',
    'ORB_GITHUB_APP_PRIVATE_KEY',
  ].filter((key) => !config[key]?.trim());
  throw new Error('GitHub credentials unavailable; missing ' + missing.join(', '));
}
if (!bearer) throw new Error('Missing ORB_VPS_MCP_TOKEN');
if (process.env.ORB_VPS_SECRET_PROVIDER === 'infisical' && !allowedRepositories.length)
  throw new Error('Missing ORB_CI_REPOSITORIES');
console.info(
  JSON.stringify({
    component: 'orb.vps',
    secretProvider: process.env.ORB_VPS_SECRET_PROVIDER || 'environment',
    githubAuth: runtime.authMode(),
  }),
);
index = createLocalIndex({ allowedRepositories, token: runtime.token });
const handle = createMcpHandler(runtime, bearer);
const server = createServer({ requestTimeout: 30000, headersTimeout: 10000 }, async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 1024 * 1024) {
        res.writeHead(413, { Connection: 'close' }).end();
        return;
      }
      chunks.push(Buffer.from(chunk));
    }
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (Array.isArray(value)) for (const item of value) headers.append(key, item);
      else if (value !== undefined) headers.set(key, value);
    }
    const method = req.method ?? 'GET';
    const target = req.url ?? '/';
    if (!target.startsWith('/') || target.startsWith('//')) {
      res.writeHead(400).end();
      return;
    }

    const request = new Request(new URL(target, 'http://127.0.0.1'), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : Buffer.concat(chunks),
    });
    const response = await handle(request);

    if (response.status >= 500) captureNodeFailure('http_5xx', response.status);
    res.writeHead(response.status, Object.fromEntries(response.headers));

    if (response.body) {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        if (res.destroyed) break;

        res.write(chunk);
      }
    }

    res.end();
  } catch {
    captureNodeFailure('http_5xx', 500);
    if (res.headersSent) res.destroy();
    else res.writeHead(500).end();
  }
});
server.listen(port, '127.0.0.1', () => {
  console.info(JSON.stringify({ component: 'orb.vps', status: 'listening', port }));
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => { void flushNodeTelemetry().finally(() => process.exit(0)); });
    setTimeout(() => process.exit(1), 10000).unref();
  });
}
}
try {
  await start();
} catch (error) {
  captureNodeFailure('startup');
  await flushNodeTelemetry();
  throw error;
}
