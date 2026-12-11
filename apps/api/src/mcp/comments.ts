import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerComments as registerShared } from '../../../../core/github/comments';
import { githubMutationDependencies } from './mutation-dependencies';
import type { McpEnv } from './shared';

export function registerComments(server: McpServer, env: McpEnv) {
  registerShared(server, env, githubMutationDependencies(env));
}
