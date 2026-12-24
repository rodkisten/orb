import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPullRequests as registerShared } from '@orb/core/github/pull-requests';
import { githubMutationDependencies } from './mutation-dependencies';
import type { McpEnv } from './shared';

export function registerPullRequests(server: McpServer, env: McpEnv) {
  registerShared(server, env, githubMutationDependencies(env));
}
