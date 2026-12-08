import { requestService } from '../../../../core/transport/service-http';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  createFileIntelligence as createSharedFileIntelligence,
  type FileIntelligenceDependencies,
} from '../../../../core/file-intelligence/service';
import { registerFileTools } from '../../../../core/file-intelligence/tools';
import { githubToken } from '../github-auth';
import { pulse } from '../pulse';
import type { McpEnv } from './shared';

export function createFileIntelligence(env: McpEnv) {
  const index: FileIntelligenceDependencies['index'] = async (input) => {
    const config = env as McpEnv & {
      ORB_RUNNER_URL?: string;
      ORB_RUNNER_TOKEN?: string;
      ORB_RUNNER_ACCESS_ID?: string;
      ORB_RUNNER_ACCESS_SECRET?: string;
    };
    const response = await requestService(
      {
        url: config.ORB_RUNNER_URL,
        token: config.ORB_RUNNER_TOKEN,
        accessId: config.ORB_RUNNER_ACCESS_ID,
        accessSecret: config.ORB_RUNNER_ACCESS_SECRET,
      },
      '/v1/files/context',
      input,
      25000,
    );
    if (!response) throw new Error('Runner not configured');
    if (!response.ok) throw new Error('Runner HTTP ' + response.status);

    return response.json();
  };
  return createSharedFileIntelligence(env, {
    transport: {
      fetch: (input, init) => fetch(input as string, init as RequestInit),
      observe: (started, status) => pulse('github.transport', started, status),
    },
    token: () => githubToken(env),
    index,
  });
}

export function registerFileIntelligence(server: McpServer, env: McpEnv) {
  registerFileTools(server, createFileIntelligence(env));
}
