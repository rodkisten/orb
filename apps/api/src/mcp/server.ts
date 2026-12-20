import { registerTools } from '../../../../core/tool-registry';
import { pulse, withPulseSpan, withPulseTrace } from '../pulse.ts';
import { registerRunner } from './runner';
import { registerHostAgent } from './host-agent';
import { registerFileIntelligence } from './file-intelligence';
import { registerWorkspaceMemory } from './workspace-memory';
import { registerRepositoryFoundation } from './repository-foundation';
import { registerCiDiagnosis } from './ci-diagnosis';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { McpEnv } from './shared';
import { registerWorkflows } from './workflows';
import { registerPullRequests } from './pull-requests';
import { registerIssues } from './issues';
import { registerGit } from './git';
import { registerComments } from './comments';
import { registerConfiguration } from './configuration';
import { registerSecretSync } from './secret-sync';
import { registerJardim } from './jardim';
import { registerJobEngine } from './job-engine';
import { registerWorktrees } from './worktrees';
import { registerDelivery } from './delivery';
import { registerFlow } from './flow';
import { flushEfficiencyMetrics, initEfficiencyMetrics } from './efficiency-runtime';

export async function serveDispatchMcp(
  request: Request,
  _dispatch: (request: Request) => Promise<Response>,
  env: McpEnv,
): Promise<Response> {
  return withPulseTrace(env, () => serveMcp(request, env));
}

async function serveMcp(request: Request, env: McpEnv): Promise<Response> {
  initEfficiencyMetrics(env);
  const server = new McpServer({ name: 'orb', version: '0.1.0' });
  const registerTool = server.registerTool.bind(server);
  server.registerTool = ((...args: unknown[]) => {
    const operation = String(args[0]);
    const handler = args[2];
    if (typeof handler === 'function') {
      args[2] = (...input: unknown[]) =>
        withPulseSpan(async () => {
          const started = performance.now();
          let status: number | null = null;
          try {
            const result = await handler(...input);
            status = result?.isError ? 500 : 200;
            return result;
          } finally {
            pulse('mcp.tool', started, status, env, operation);
          }
        });
    }
    return Reflect.apply(registerTool, server, args);
  }) as typeof server.registerTool;
  registerTools(server, env, {
    registerRunner,
    registerHostAgent,

    registerFileIntelligence,
    registerWorkflows,
    registerCiDiagnosis,
    registerPullRequests,
    registerIssues,
    registerGit,
    registerWorkspaceMemory,
    registerRepositoryFoundation,
    registerComments,
    registerConfiguration,
    registerSecretSync,
  });
  registerJardim(server, env);
  registerJobEngine(server, env);
  registerWorktrees(server, env);
  registerDelivery(server, env);
  registerFlow(server, env);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const started = performance.now();
  let status: number | null = null;
  try {
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    status = response.status;
    return response;
  } finally {
    // Report at the request boundary: always correct, runs even on failure,
    // and avoids a timer in a serverless isolate.
    flushEfficiencyMetrics();
    pulse('mcp.transport', started, status, env);
  }
}
