import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerIssues as registerSharedIssues } from "../../../../core/github/issues";
import { githubAuthMode, githubToken } from "../github-auth";
import { pulse } from "../pulse";
import type { McpEnv } from "./shared";

export function registerIssues(server: McpServer, env: McpEnv) {
  registerSharedIssues(server, env, {
    transport: {
      fetch: (url, options) => fetch(url as string, options as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    authMode: () => githubAuthMode(env),
    token: () => githubToken(env),
  });
}
