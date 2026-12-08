import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerConfiguration as registerShared } from "../../../../core/github/configuration";
import { githubMutationDependencies } from "./mutation-dependencies";
import type { McpEnv } from "./shared";

export function registerConfiguration(server: McpServer, env: McpEnv) {
  registerShared(server, env, githubMutationDependencies(env));
}
