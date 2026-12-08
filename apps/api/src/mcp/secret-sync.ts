import { githubFetch } from "./github-client";
import {
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./github-client";
import {
  repository,
  environmentName,
  variableName,
  writeAnnotations,
  repositoryAllowed,
  reply,
} from "./shared";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { repositoryRead } from "../repository-read";
import { githubAuthMode, githubToken } from "../github-auth";
import { sealGitHubSecret } from "./sealed-secret";

export function registerSecretSync(
  server: McpServer,
  env: Parameters<typeof repositoryRead>[0],
) {
  server.registerTool(
    "github_secret_upsert",
    {
      description:
        "Synchronize a preconfigured Worker secret to its fixed GitHub Actions destination by alias. Never accepts or returns secret values.",
      inputSchema: { alias: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) },
      annotations: writeAnnotations,
    },
    async ({ alias }) => {
      try {
        const bindings = env as unknown as Record<string, unknown>;
        const raw = bindings.ORB_SECRET_SYNC_MAP;
        const bootstrapMapping = Object.fromEntries(
          ["CLIENT_ID", "CLIENT_SECRET", "ACCESS_ID", "ACCESS_SECRET"].map(
            (suffix) => [
              "infisical-" + suffix.toLowerCase().replaceAll("_", "-"),
              {
                binding: "ORB_SYNC_VALUE_INFISICAL_" + suffix,
                repository: "rodkisten/orb",
                name: "ORB_INFISICAL_" + suffix,
              },
            ],
          ),
        );
        if (
          (raw !== undefined &&
            (typeof raw !== "string" || raw.length > 32768)) ||
          githubAuthMode(env) !== "app"
        )
          return reply({ error: "Secret synchronization unavailable" }, true);
        const mapping = z
          .record(
            z.object({
              binding: z.string().regex(/^ORB_SYNC_VALUE_[A-Z0-9_]+$/),
              repository,
              environment: environmentName.optional(),
              name: variableName,
            }),
          )
          .parse({
            ...(typeof raw === "string" ? JSON.parse(raw) : {}),
            ...bootstrapMapping,
          });
        if (!Object.prototype.hasOwnProperty.call(mapping, alias))
          return reply({ error: "Unknown secret alias" }, true);
        const target = mapping[alias]!;
        if (!repositoryAllowed(env, target.repository))
          return reply({ error: "Destination unavailable" }, true);
        const value = bindings[target.binding];
        if (
          typeof value !== "string" ||
          !value ||
          new TextEncoder().encode(value).length > 48000
        )
          return reply({ error: "Source unavailable" }, true);
        const token = await githubToken(env);
        // Environment-scoped secret endpoints require separate runtime verification.
        // Never fall back to repository scope for an environment destination.
        if (target.environment)
          return reply(
            { error: "Environment secret synchronization not yet verified" },
            true,
          );
        const endpoint =
          githubRepositoryUrl(target.repository) + "/actions/secrets";
        const headers = githubHeaders(token, "2022-11-28", true);
        const signal = githubTimeout(15000);
        const keyResponse = await githubFetch(endpoint + "/public-key", {
          headers,
          signal,
        });
        if (!keyResponse.ok)
          return reply(
            { error: "Public key unavailable", status: keyResponse.status },
            true,
          );
        const key = z
          .object({ key: z.string(), key_id: z.string() })
          .parse(await keyResponse.json());
        const encrypted_value = await sealGitHubSecret(key.key, value);
        const response = await githubFetch(
          endpoint + "/" + encodeURIComponent(target.name),
          {
            method: "PUT",
            headers,
            signal,
            body: JSON.stringify({ encrypted_value, key_id: key.key_id }),
          },
        );
        await response.body?.cancel();
        return reply(
          { accepted: response.ok, status: response.status, alias },
          !response.ok,
        );
      } catch {
        return reply({ error: "Secret synchronization not confirmed" }, true);
      }
    },
  );
}
