import { githubFetch } from "./github-client";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GithubMutationDependencies } from "./mutations";
import { repositoryAllowed, reply, type RepositoryPolicy } from "../contracts";
import {
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./github-client";
import { repository, runId, annotations, writeAnnotations } from "../schemas";
import { mutateResource } from "./mutations";
export function registerPullRequests(
  server: McpServer,
  env: RepositoryPolicy,
  dependencies: GithubMutationDependencies & { appId?: string },
) {
  async function pullOperation(
    repo: string,
    pr: number,
    action: "sync" | "checks",
    expectedHead?: string,
  ) {
    if (!repositoryAllowed(env, repo))
      return reply({ error: "Repository unavailable" }, true);
    if (action === "sync" && dependencies.authMode() !== "app")
      return reply({ error: "GitHub App required" }, true);
    try {
      const token = await dependencies.token();
      const base = githubRepositoryUrl(repo);
      const headers = githubHeaders(token, "2022-11-28", true);
      const signal = githubTimeout(15000);
      const request = await githubFetch(
        dependencies.transport,
        base + "/pulls/" + pr,
        {
          headers,
          signal,
        },
      );
      if (!request.ok)
        return reply(
          { error: "Pull request unavailable", status: request.status },
          true,
        );
      const pull = (await request.json()) as {
        state: string;
        merged: boolean;
        head: { sha: string };
        base: { ref: string };
      };
      if (action === "sync") {
        if (
          pull.state !== "open" ||
          pull.merged ||
          pull.head.sha !== expectedHead
        )
          return reply(
            { error: "PR closed or head changed; refresh before syncing" },
            true,
          );
        const response = await githubFetch(
          dependencies.transport,
          base + "/pulls/" + pr + "/update-branch",
          {
            method: "PUT",
            headers,
            signal,
            body: JSON.stringify({ expected_head_sha: expectedHead }),
          },
        );
        return reply(
          { accepted: response.ok, status: response.status, pr, expectedHead },
          !response.ok,
        );
      }
      const sha = encodeURIComponent(pull.head.sha);
      const [checks, statuses] = await Promise.all([
        githubFetch(
          dependencies.transport,
          base + "/commits/" + sha + "/check-runs?per_page=30",
          {
            headers,
            signal,
          },
        ),
        githubFetch(
          dependencies.transport,
          base + "/commits/" + sha + "/status?per_page=30",
          {
            headers,
            signal,
          },
        ),
      ]);
      if (!checks.ok || !statuses.ok)
        return reply(
          {
            error: "Checks unavailable",
            checksStatus: checks.status,
            commitStatus: statuses.status,
          },
          true,
        );
      const checkData = (await checks.json()) as {
        total_count: number;
        check_runs: Array<{
          name: string;
          status: string;
          conclusion: string | null;
          html_url: string;
        }>;
      };
      const statusData = (await statuses.json()) as {
        state: string;
        total_count: number;
        statuses: Array<{ context: string; state: string }>;
      };
      return reply({
        pr,
        headSha: pull.head.sha,
        base: pull.base.ref,
        checks: checkData.check_runs.map((c) => ({
          name: c.name,
          status: c.status,
          conclusion: c.conclusion,
          url: c.html_url,
        })),
        checkCount: checkData.total_count,
        combinedStatus: statusData.state,
        statuses: statusData.statuses.map((s) => ({
          context: s.context,
          state: s.state,
        })),
        statusCount: statusData.total_count,
        requiredChecksVerified: false,
      });
    } catch {
      return reply(
        {
          error:
            action === "sync"
              ? "Sync not confirmed; inspect PR before retrying"
              : "GitHub request failed",
        },
        true,
      );
    }
  }
  server.registerTool(
    "github_pr_sync",
    {
      description:
        "Request GitHub to update an open PR from its base branch. Requires the current expected head SHA.",
      inputSchema: {
        repository,
        prNumber: runId,
        expectedHeadSha: z.string().regex(/^[a-f0-9]{40}$/i),
      },
      annotations: writeAnnotations,
    },
    async (args) =>
      pullOperation(
        args.repository,
        args.prNumber,
        "sync",
        args.expectedHeadSha,
      ),
  );
  server.registerTool(
    "github_pr_checks",
    {
      description:
        "Inspect current PR head check runs and commit statuses. Does not determine branch protection requirements.",
      inputSchema: { repository, prNumber: runId },
      annotations,
    },
    async (args) => pullOperation(args.repository, args.prNumber, "checks"),
  );
  const title = z.string().min(1).max(256);
  const bodyText = z.string().max(60000);
  const refName = z.string().min(1).max(255);
  server.registerTool(
    "github_pr_create",
    {
      description: "Create a pull request from an existing branch.",
      annotations: writeAnnotations,
      inputSchema: {
        repository,
        title,
        body: bodyText.optional(),
        head: refName,
        base: refName,
        draft: z.boolean().default(true),
      },
    },
    async ({ repository: repo, ...body }) =>
      mutateResource(env, dependencies, repo, "/pulls", "POST", body),
  );
  server.registerTool(
    "github_pr_edit",
    {
      description:
        "Edit PR title, description or base branch. Does not merge or close the PR.",
      annotations: writeAnnotations,
      inputSchema: {
        repository,
        prNumber: runId,
        title: title.optional(),
        body: bodyText.optional(),
        base: refName.optional(),
      },
    },
    async ({ repository: repo, prNumber, ...body }) =>
      mutateResource(
        env,
        dependencies,
        repo,
        "/pulls/" + prNumber,
        "PATCH",
        body,
      ),
  );
}
