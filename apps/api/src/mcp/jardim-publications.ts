import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { reply, writeAnnotations } from "./shared";

const key = z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/);
const snapshot = z.object({
  memory: z.object({
    id: z.string().uuid(),
    title: z.string(),
    body: z.string(),
    tags: z.array(z.string()),
    createdAt: z.string(),
  }),
  revision: z.number().int().positive(),
  deletedAt: z.string().nullable(),
});

async function requestPublication(
  service: Fetcher | undefined,
  token: string | undefined,
  publicationKey: string,
  entry?: unknown,
) {
  if (!service)
    return reply({ error: "Jardim service binding not configured" }, true);
  if (!token)
    return reply({ error: "Jardim publication not configured" }, true);

  let stage = "transport";
  try {
    const response = await service.fetch(
      "https://jardim.migos.club/v2/publications/" + publicationKey,
      {
        method: entry ? "PUT" : "GET",
        redirect: "manual",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
        },
        ...(entry ? { body: JSON.stringify(entry) } : {}),
      },
    );

    if (!response.ok) {
      return reply(
        {
          error:
            response.status === 404 && !entry
              ? "Generic publication not found"
              : "Jardim request rejected",
          status: response.status,
          namespace: "generic",
          key: publicationKey,
        },
        true,
      );
    }

    stage = "receipt";
    const data: unknown = await response.json();
    const receipt = entry
      ? z
          .object({
            key: z.literal(publicationKey),
            operationId: z.string().uuid(),
            status: z.literal("accepted"),
            snapshot,
          })
          .safeParse(data)
      : snapshot.extend({ key: z.literal(publicationKey) }).safeParse(data);

    if (!receipt.success)
      return reply({ error: "Publication receipt invalid" }, true);

    return reply(receipt.data);
  } catch (error) {
    const kind = error instanceof Error ? error.name : "UnknownError";
    const reason = error instanceof Error ? error.message : "";
    const diagnostic = /redirect/i.test(reason)
      ? "redirect"
      : /illegal invocation/i.test(reason)
        ? "invocation"
        : /fetch|network|connect/i.test(reason)
          ? "network"
          : /request|url|header/i.test(reason)
            ? "request"
            : "other";
    console.error("jardim.publication.transport", { stage, kind, diagnostic });
    return reply(
      {
        error: "Jardim request not confirmed; retry identical request",
        stage,
        kind,
        diagnostic,
      },
      true,
    );
  }
}

export function registerJardimPublications(
  server: McpServer,
  token?: string,
  service?: Fetcher,
) {
  server.registerTool(
    "jardim_publish",
    {
      description:
        "Create or update a private Jardim note. Use baseRevision zero for creation, otherwise read the current revision first. Retry with the same operationId and payload.",
      annotations: writeAnnotations,
      inputSchema: {
        key,
        operationId: z.string().uuid(),
        createdAt: z.string().datetime(),
        baseRevision: z
          .number()
          .int()
          .nonnegative()
          .max(Number.MAX_SAFE_INTEGER),
        title: z.string().trim().min(1).max(160),
        markdown: z.string().trim().min(1).max(100000),
        tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
      },
    },
    async ({ key: publicationKey, ...entry }) =>
      requestPublication(service, token, publicationKey, entry),
  );
  server.registerTool(
    "jardim_get",
    {
      description:
        "Read a generic private Jardim note by its stable key and obtain its current revision. Does not read faith studies or automated diaries.",
      annotations: { readOnlyHint: true },
      inputSchema: { key },
    },
    async ({ key: publicationKey }) =>
      requestPublication(service, token, publicationKey),
  );
}
