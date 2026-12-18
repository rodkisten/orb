import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { annotations, writeAnnotations, type McpEnv } from './shared';

import { historyIndex, sessionAction, sessionId, snapshotVersion } from './prisma-session-schema';

import { createPrismaSessionTransport } from './prisma-session-transport';

import { registerSessionLifecycle } from './prisma-session-lifecycle';

export function registerPrismaSessions(server: McpServer, env: McpEnv) {
  const call = createPrismaSessionTransport(env);

  registerSessionLifecycle(server, call);

  server.registerTool(
    'prisma_session_run',
    {
      description:
        'Execute one action in an owned persistent tab. Click and fill require a fresh semantic reference and snapshot token. Capture another snapshot after mutations.',
      inputSchema: {
        sessionId,
        step: sessionAction,
      },
      annotations: writeAnnotations,
    },
    async ({ sessionId, step }) =>
      call('session.run', {
        sessionId,
        ...step,
      }),
  );

  server.registerTool(
    'prisma_session_snapshot',
    {
      description:
        'Capture a versioned semantic snapshot with element references and a fresh action token.',
      inputSchema: { sessionId },
      annotations: writeAnnotations,
    },
    async (input) => call('session.snapshot', input),
  );

  server.registerTool(
    'prisma_session_history',
    {
      description:
        'Read paginated structural snapshot history. Private scalar values are not persisted.',
      inputSchema: {
        sessionId,
        index: historyIndex.default(0),
      },
      annotations,
    },
    async (input) => call('session.history', input),
  );

  server.registerTool(
    'prisma_session_diff',
    {
      description:
        'Compare two retained structural snapshot versions belonging to the same session.',
      inputSchema: {
        sessionId,
        from: snapshotVersion,
        to: snapshotVersion,
      },
      annotations,
    },
    async (input) => call('session.diff', input),
  );
}
