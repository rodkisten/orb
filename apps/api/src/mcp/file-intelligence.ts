import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createFileIntelligence as createSharedFileIntelligence, type FileIntelligenceDependencies } from "../../../../core/file-intelligence/service";
import { registerFileTools } from "../../../../core/file-intelligence/tools";
import { githubToken } from "../github-auth";
import { pulse } from "../pulse";
import type { McpEnv } from "./shared";

export function createFileIntelligence(env: McpEnv) {
  const index: FileIntelligenceDependencies["index"] = async (input) => {
    const config = env as McpEnv & {
      ORB_RUNNER_URL?: string;
      ORB_RUNNER_TOKEN?: string;
      ORB_RUNNER_ACCESS_ID?: string;
      ORB_RUNNER_ACCESS_SECRET?: string;
    };
      const base = new URL(config.ORB_RUNNER_URL ?? "");
      if (
        base.protocol !== "https:" ||
        base.username ||
        base.password ||
        !config.ORB_RUNNER_TOKEN
      )
        throw new Error("Runner not configured");
      const headers = new Headers({
        Authorization: "Bearer " + config.ORB_RUNNER_TOKEN,
        "Content-Type": "application/json",
      });
      if (config.ORB_RUNNER_ACCESS_ID && config.ORB_RUNNER_ACCESS_SECRET) {
        headers.set("CF-Access-Client-Id", config.ORB_RUNNER_ACCESS_ID);
        headers.set("CF-Access-Client-Secret", config.ORB_RUNNER_ACCESS_SECRET);
      }
      const response = await fetch(new URL("/v1/files/context", base), {
        method: "POST",
        headers,
        redirect: "manual",
        signal: AbortSignal.timeout(25000),
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error("Runner HTTP " + response.status);

    return response.json();
  };
  return createSharedFileIntelligence(env, {
    transport: {
      fetch: (input, init) => fetch(input as string, init as RequestInit),
      observe: (started, status) => pulse("github.transport", started, status),
    },
    token: () => githubToken(env),
    index,
  });
}

export function registerFileIntelligence(server: McpServer, env: McpEnv) {
  registerFileTools(server, createFileIntelligence(env));
}
