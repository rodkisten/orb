import { createCommitBatchHandler } from "./git";
import {
  worktreeCommitSchema,
  prepareWorktreePublication,
} from "./worktree-publication";
import {
  requestService,
  type ServiceCredentials,
} from "../../../../core/transport/service-http";
import { repositoryAllowed, reply, type McpEnv } from "./shared";

type Config = McpEnv & {
  ORB_HOST_AGENT_URL?: string;
  ORB_HOST_AGENT_TOKEN?: string;
  ORB_HOST_AGENT_ACCESS_ID?: string;
  ORB_HOST_AGENT_ACCESS_SECRET?: string;
};

const MAX_RESPONSE = 4 * 1024 * 1024;

export async function boundedJson(response: Response) {
  if (!response.body) throw new Error("WORKTREE_INVALID_RESPONSE");

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let size = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > MAX_RESPONSE) {
        await reader.cancel();
        throw new Error("WORKTREE_RESPONSE_LIMIT");
      }

      text += decoder.decode(value, {
        stream: true,
      });
    }

    text += decoder.decode();

    const value: unknown = JSON.parse(text);

    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error("WORKTREE_INVALID_RESPONSE");

    return value as Record<string, unknown>;
  } finally {
    reader.releaseLock();
  }
}

export function createWorktreeCommitHandler(
  env: McpEnv,
  expectedBranch?: string,
) {
  const config = env as Config;
  const credentials: ServiceCredentials = {
    url: config.ORB_HOST_AGENT_URL,
    token: config.ORB_HOST_AGENT_TOKEN,
    accessId: config.ORB_HOST_AGENT_ACCESS_ID,
    accessSecret: config.ORB_HOST_AGENT_ACCESS_SECRET,
  };

  return async (input: unknown) => {
    const parsed = worktreeCommitSchema.safeParse(input);

    if (!parsed.success)
      return reply({ error: "INVALID_WORKTREE_INPUT" }, true);

    const body = parsed.data;

    if (!repositoryAllowed(env, body.repository))
      return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);

    if (!credentials.url || !credentials.token)
      return reply({ error: "WORKTREES_UNCONFIGURED" }, true);

    let prepared: Awaited<ReturnType<typeof prepareWorktreePublication>>;

    try {
      const response = await requestService(
        credentials,
        "/worktrees/changeset",
        {
          repository: body.repository,
          id: body.id,
          fingerprint: body.fingerprint,
        },
        30000,
      );

      if (!response) return reply({ error: "WORKTREES_UNCONFIGURED" }, true);

      const value = await boundedJson(response);

      if (!response.ok) {
        const error =
          typeof value.error === "string" &&
          /^[A-Z0-9_]{1,100}$/.test(value.error)
            ? value.error
            : `WORKTREE_HTTP_${response.status}`;

        return reply(
          {
            error,
            status: response.status,
            publicationAttempted: false,
          },
          true,
        );
      }

      prepared = await prepareWorktreePublication(body, value);
    } catch (error) {
      const code =
        error instanceof Error &&
        /^WORKTREE_PUBLICATION_[A-Z0-9_]+$/.test(error.message)
          ? error.message
          : "WORKTREE_PUBLICATION_PREPARATION_FAILED";

      return reply(
        {
          error: code,
          publicationAttempted: false,
        },
        true,
      );
    }

    if (
      expectedBranch !== undefined &&
      prepared.commit.branch !== expectedBranch
    ) {
      return reply(
        {
          error: "DELIVERY_BRANCH_MISMATCH",
          publicationAttempted: false,
        },
        true,
      );
    }

    return createCommitBatchHandler(env, prepared.snapshot)(prepared.commit);
  };
}
