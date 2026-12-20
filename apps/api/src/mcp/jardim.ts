import { registerJardimPublications } from "./jardim-publications";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { reply, writeAnnotations, type McpEnv } from "./shared";

export function registerJardim(server: McpServer, env: McpEnv) {
  const token = (env as McpEnv & { JARDIM_AUTOMATION_TOKEN?: string })
    .JARDIM_AUTOMATION_TOKEN;
  const service = (env as McpEnv & { JARDIM_API?: Fetcher }).JARDIM_API;
  registerJardimPublications(server, token, service);
  server.registerTool(
    "jardim_get_faith",
    {
      description: "Read a private faith study by section and stable key.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        section: z.enum(["fides-et-ratio", "sacra-scriptura", "bibliotheca"]),
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
      },
    },
    async ({ section, key }) => {
      if (!service || !token)
        return reply({ error: "Jardim service not configured" }, true);
      try {
        const response = await service.fetch(
          "https://jardim.migos.club/v2/faith/publications/" +
            section +
            "/" +
            key,
          {
            method: "GET",
            redirect: "manual",
            headers: { authorization: "Bearer " + token },
          },
        );
        if (!response.ok)
          return reply(
            {
              error: "Faith lookup rejected",
              status: response.status,
              section,
              key,
            },
            true,
          );
        const receipt = z
          .object({
            id: z.string().uuid(),
            section: z.literal(section),
            key: z.literal(key),
            title: z.string(),
            markdown: z.string(),
            tags: z.array(z.string()),
            createdAt: z.string(),
          })
          .safeParse(await response.json());
        return receipt.success
          ? reply(receipt.data)
          : reply({ error: "Faith lookup receipt invalid" }, true);
      } catch {
        return reply({ error: "Faith lookup not confirmed" }, true);
      }
    },
  );
  server.registerTool(
    "jardim_publish_faith",
    {
      description:
        "Publish a private faith study to Jardim Cloud. Identical retries are safe.",
      annotations: writeAnnotations,
      inputSchema: {
        section: z.enum(["fides-et-ratio", "sacra-scriptura", "bibliotheca"]),
        key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,79}$/),
        title: z.string().min(1).max(160),
        markdown: z.string().min(1).max(100000),
        tags: z.array(z.string().min(1).max(40)).max(8).optional(),
      },
    },
    async (entry) => {
      if (!token)
        return reply({ error: "Jardim publication not configured" }, true);

      try {
        if (!service)
          return reply(
            { error: "Jardim service binding not configured" },
            true,
          );
        const response = await service.fetch(
          "https://jardim.migos.club/v2/faith/publications",
          {
            method: "POST",
            redirect: "manual",
            headers: {
              authorization: "Bearer " + token,
              "content-type": "application/json",
            },
            body: JSON.stringify(entry),
          },
        );

        if (!response.ok)
          return reply(
            {
              error: "Faith publication rejected",
              status: response.status,
            },
            true,
          );

        const receipt = z
          .object({
            id: z.string().uuid(),
            section: z.literal(entry.section),
            key: z.literal(entry.key),
            created: z.boolean(),
          })
          .safeParse(await response.json());

        if (!receipt.success)
          return reply({ error: "Publication receipt invalid" }, true);

        return reply(receipt.data);
      } catch {
        return reply(
          { error: "Publication not confirmed; retry identical entry" },
          true,
        );
      }
    },
  );
  server.registerTool(
    "jardim_publish_diary",
    {
      description:
        "Publish a private daily diary entry directly to Jardim Cloud. Identical retries are safe. Never publish invented events.",
      annotations: writeAnnotations,
      inputSchema: {
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        period: z.enum(["morning", "evening"]),
        title: z.string().min(1).max(160),
        markdown: z.string().min(1).max(100000),
        tags: z.array(z.string().min(1).max(40)).max(8).optional(),
        music: z
          .object({
            title: z.string().min(1).max(160),
            artist: z.string().min(1).max(160),
            url: z.string().url().optional(),
          })
          .optional(),
        image: z
          .object({
            alt: z.string().min(1).max(160),
            url: z.string().url().optional(),
            mediaId: z.string().uuid().optional(),
          })
          .optional(),
      },
    },
    async ({ date, period, ...entry }) => {
      if (!token)
        return reply({ error: "Jardim publication not configured" }, true);
      try {
        const response = await fetch(
          "https://jardim.migos.club/v2/diary/automated/" + date + "/" + period,
          {
            method: "PUT",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
            headers: {
              authorization: "Bearer " + token,
              "content-type": "application/json",
            },
            body: JSON.stringify(entry),
          },
        );
        if (!response.ok)
          return reply(
            { error: "Jardim publication rejected", status: response.status },
            true,
          );
        const receipt = z
          .object({
            id: z.string().uuid(),
            created: z.boolean(),
          })
          .safeParse(await response.json());
        if (!receipt.success)
          return reply({ error: "Publication receipt invalid" }, true);
        return reply({
          ...receipt.data,
          date,
          period,
          textUrl:
            "https://jardim.migos.club/v2/diary/automated/" +
            date +
            "/" +
            period +
            ".txt",
        });
      } catch {
        return reply(
          { error: "Publication not confirmed; retry identical entry" },
          true,
        );
      }
    },
  );
}
