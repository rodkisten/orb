import { z } from "zod";
import { rankFiles } from "./file-ranking";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { githubToken } from "../github-auth";
import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
} from "./github-client";
import {
  annotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

type Commit = {
  sha: string;
  html_url: string;
  commit: { message: string };
  parents?: { sha: string }[];
  files?: { filename: string; previous_filename?: string }[];
};
type Pull = { number: number; title: string; html_url: string; body?: string };
type Issue = {
  number: number;
  title: string;
  html_url: string;
  pull_request?: unknown;
};

export function createFileIntelligence(env: McpEnv) {
  const inputSchema = {
    repository,
    path: z
      .string()
      .min(1)
      .max(512)
      .refine((p) =>
        p
          .split("/")
          .every(
            (s) => s && s !== "." && s !== ".." && !/[\\\x00-\x1f]/.test(s),
          ),
      ),
    ref: z.string().min(1).max(255).optional(),
    page: z.number().int().min(1).max(1000).default(1),
    limit: z.number().int().min(1).max(5).default(3),
  };
  async function history({
    repository: repo,
    path,
    ref,
    page,
    limit,
  }: {
    repository: string;
    path: string;
    ref?: string;
    page: number;
    limit: number;
  }) {
    if (!repositoryAllowed(env, repo))
      return reply({ error: "Repository unavailable" }, true);
    const token = await githubToken(env).catch(() => null);
    if (!token) return reply({ error: "GitHub credentials unavailable" }, true);
    const base = githubRepositoryUrl(repo);
    const warnings: string[] = [];
    async function read<T>(suffix: string, query?: Record<string, string>) {
      const url = new URL(base + suffix);
      for (const [key, value] of Object.entries(query ?? {}))
        url.searchParams.set(key, value);
      const response = await githubFetch(url, {
        headers: githubHeaders(token!),
      });
      if (!response.ok) throw new Error("GitHub HTTP " + response.status);
      return {
        data: (await response.json()) as T,
        more: (response.headers.get("link") ?? "").includes('rel="next"'),
      };
    }
    try {
      const revision =
        ref ?? (await read<{ default_branch: string }>("")).data.default_branch;
      const sha = (
        await read<Commit>("/commits/" + encodeURIComponent(revision))
      ).data.sha;
      const history = await read<Commit[]>("/commits", {
        sha,
        path,
        page: String(page),
        per_page: String(limit),
      });
      const changes = new Map<string, Set<string>>();
      const renames: { commit: string; from: string; to: string }[] = [];
      const pulls = new Map<number, Pull>();
      const pullCommits = new Map<number, Set<string>>();
      const references = new Map<
        number,
        Map<
          string,
          { kind: "commit" | "pull_request"; source: string; reference: string }
        >
      >();
      function collectReferences(
        message: string,
        kind: "commit" | "pull_request",
        source: string,
      ) {
        for (const match of message.matchAll(
          /(?:^|\s)(?:fix(?:es|ed)?|clos(?:e|es|ed)|resolv(?:e|es|ed))\s+#(\d+)\b/gi,
        )) {
          const number = Number(match[1]);
          if (!Number.isSafeInteger(number) || number < 1) continue;
          const evidence = references.get(number) ?? new Map();
          evidence.set(kind + ":" + source, {
            kind,
            source,
            reference: match[0].trim(),
          });
          references.set(number, evidence);
        }
      }
      const queue = history.data.map((commit) => ({
        commit,
        historicalPath: path,
      }));
      const seen = new Set<string>();
      const visitedNames = new Set<string>();
      const processed: { commit: Commit; historicalPath: string }[] = [];
      let renameHops = 0;
      for (const { commit, historicalPath } of queue) {
        const key = commit.sha + ":" + historicalPath;
        if (seen.has(key)) continue;
        if (processed.length >= 15) {
          warnings.push("Rename history commit budget reached");
          break;
        }
        seen.add(key);
        processed.push({ commit, historicalPath });
        collectReferences(commit.commit.message, "commit", commit.sha);
        try {
          const detail = await read<Commit>("/commits/" + commit.sha, {
            per_page: "100",
          });
          if (detail.more)
            warnings.push("Commit files truncated: " + commit.sha);
          for (const file of detail.data.files ?? []) {
            if (file.filename === historicalPath && file.previous_filename) {
              renames.push({
                commit: commit.sha,
                from: file.previous_filename,
                to: historicalPath,
              });
              const parent = detail.data.parents?.[0]?.sha;
              const nameKey = parent + ":" + file.previous_filename;
              if (parent && renameHops < 3 && !visitedNames.has(nameKey)) {
                visitedNames.add(nameKey);
                renameHops++;
                try {
                  const older = await read<Commit[]>("/commits", {
                    sha: parent,
                    path: file.previous_filename,
                    per_page: String(limit),
                    page: "1",
                  });
                  queue.push(
                    ...older.data.map((commit) => ({
                      commit,
                      historicalPath: file.previous_filename!,
                    })),
                  );
                  if (older.more)
                    warnings.push(
                      "Earlier name history truncated: " +
                        file.previous_filename,
                    );
                } catch {
                  warnings.push(
                    "Earlier name history unavailable: " +
                      file.previous_filename,
                  );
                }
              } else
                warnings.push(
                  "Rename traversal bounded or parent unavailable: " +
                    historicalPath,
                );
              if ((detail.data.parents?.length ?? 0) > 1)
                warnings.push(
                  "Rename traversal uses first parent: " + commit.sha,
                );
            }
            if (file.filename !== historicalPath) {
              const commits = changes.get(file.filename) ?? new Set<string>();
              commits.add(commit.sha);
              changes.set(file.filename, commits);
            }
          }
        } catch {
          warnings.push("Commit details unavailable: " + commit.sha);
        }
        try {
          const associated = await read<Pull[]>(
            "/commits/" + commit.sha + "/pulls",
            { per_page: "30" },
          );
          if (associated.more)
            warnings.push("Associated PRs truncated: " + commit.sha);
          for (const pull of associated.data) {
            pulls.set(pull.number, pull);
            const commits = pullCommits.get(pull.number) ?? new Set<string>();
            commits.add(commit.sha);
            pullCommits.set(pull.number, commits);
            collectReferences(
              pull.body ?? "",
              "pull_request",
              String(pull.number),
            );
          }
        } catch {
          warnings.push("Associated PRs unavailable: " + commit.sha);
        }
      }
      const issues: Issue[] = [];
      if (references.size > 5)
        warnings.push("Issue lookup limited to five references");
      for (const number of [...references.keys()].slice(0, 5)) {
        try {
          const issue = (await read<Issue>("/issues/" + number)).data;
          if (!issue.pull_request)
            issues.push({
              number: issue.number,
              title: issue.title,
              html_url: issue.html_url,
            });
        } catch {
          warnings.push("Issue unavailable: #" + number);
        }
      }
      if (renames.length && page > 1)
        warnings.push("Rename history is scoped to the requested page");
      return reply({
        repository: repo,
        path,
        sha,
        page,
        nextPage: history.more ? page + 1 : null,
        complete: !history.more && page === 1 && warnings.length === 0,
        warnings,
        commits: processed.map(({ commit: c, historicalPath }) => ({
          sha: c.sha,
          url: c.html_url,
          message: c.commit.message,
          historicalPath,
        })),
        renameHops,
        renames,
        relatedFiles: [...changes]
          .map(([target, commits]) => ({
            target,
            kind: "co_change",
            confirmed: false,
            commits: [...commits],
          }))
          .sort((a, b) => b.commits.length - a.commits.length),
        pullRequests: [...pulls.values()].map(
          ({ number, title, html_url }) => ({
            number,
            title,
            url: html_url,
            evidence: "commit_association",
            commits: [...(pullCommits.get(number) ?? [])],
          }),
        ),
        issues: issues.map((issue) => ({
          ...issue,
          evidence: "closing_reference",
          sources: [...(references.get(issue.number)?.values() ?? [])],
        })),
      });
    } catch (error) {
      return reply(
        {
          error: error instanceof Error ? error.message : "History unavailable",
        },
        true,
      );
    }
  }
  const contextSchema = z.object({
    ...inputSchema,
    depth: z.number().int().min(1).max(5).default(3),
  });
  async function context(
    input: z.infer<typeof contextSchema>,
    staticOnly = false,
  ) {
    const started = Date.now();
    let data;
    if (staticOnly) {
      if (!repositoryAllowed(env, input.repository))
        return reply({ error: "Repository unavailable" }, true);
      const token = await githubToken(env).catch(() => null);
      if (!token)
        return reply({ error: "GitHub credentials unavailable" }, true);
      try {
        const base = githubRepositoryUrl(input.repository);
        async function readRevision(suffix: string) {
          const response = await githubFetch(new URL(base + suffix), {
            headers: githubHeaders(token!),
            signal: AbortSignal.timeout(10000),
          });
          if (!response.ok) throw new Error("GitHub HTTP " + response.status);
          return (await response.json()) as {
            default_branch?: string;
            sha?: string;
          };
        }
        const revision = input.ref ?? (await readRevision("")).default_branch;
        if (!revision) throw new Error("Default branch unavailable");
        const sha = (
          await readRevision("/commits/" + encodeURIComponent(revision))
        ).sha;
        if (!sha || !/^[a-f0-9]{40}$/.test(sha))
          throw new Error("Invalid revision");
        data = {
          repository: input.repository,
          path: input.path,
          sha,
          complete: false,
          warnings: [],
        };
      } catch (error) {
        return reply(
          {
            error:
              error instanceof Error ? error.message : "Revision unavailable",
          },
          true,
        );
      }
    } else {
      const result = await history(input);
      if (result.isError) return result;
      data = JSON.parse(result.content[0].text);
    }
    const revisionMs = Date.now() - started;
    const indexStarted = Date.now();
    const config = env as McpEnv & {
      ORB_RUNNER_URL?: string;
      ORB_RUNNER_TOKEN?: string;
      ORB_RUNNER_ACCESS_ID?: string;
      ORB_RUNNER_ACCESS_SECRET?: string;
    };
    try {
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
        body: JSON.stringify({
          repository: input.repository,
          sha: data.sha,
          path: input.path,
          depth: input.depth,
        }),
      });
      if (!response.ok) throw new Error("Runner HTTP " + response.status);
      const index = (await response.json()) as {
        sha: string;
        path: string;
        dependencies: unknown[];
        dependents: unknown[];
        tests: unknown[];
        warnings: unknown[];
      };
      if (
        index.sha !== data.sha ||
        index.path !== input.path ||
        !Array.isArray(index.dependencies) ||
        !Array.isArray(index.dependents) ||
        !Array.isArray(index.tests)
      )
        throw new Error("Invalid index response");
      return reply({
        ...data,
        complete: false,
        staticAnalysis: index,
        timings: {
          revisionAndHistoryMs: revisionMs,
          indexMs: Date.now() - indexStarted,
          totalMs: Date.now() - started,
        },
        sections: {
          history: {
            complete: data.complete,
            status: staticOnly ? "not_requested" : "queried",
          },
          dependencies: { status: "indexed" },
          tests: { status: "indexed" },
        },
        warnings: [...data.warnings, ...(index.warnings ?? [])],
      });
    } catch (error) {
      data.warnings.push(
        error instanceof Error ? error.message : "Runner unavailable",
      );
    }
    return reply({
      ...data,
      complete: false,
      timings: {
        revisionAndHistoryMs: revisionMs,
        indexMs: Date.now() - indexStarted,
        totalMs: Date.now() - started,
      },
      sections: {
        history: {
          complete: data.complete,
          status: staticOnly ? "not_requested" : "queried",
        },
        dependencies: { status: "not_indexed" },
        tests: { status: "not_indexed" },
      },
      warnings: [
        ...data.warnings,
        staticOnly
          ? "Static dependency index unavailable."
          : "Static dependency index unavailable; history evidence only.",
      ],
    });
  }
  async function impact(input: z.infer<typeof contextSchema>) {
    const result = await context(input);
    if (result.isError) return result;
    const data = JSON.parse(result.content[0].text);
    return reply({
      repository: data.repository,
      path: data.path,
      sha: data.sha,
      complete: false,
      sections: data.sections,
      affectedFiles: data.staticAnalysis?.dependents ?? null,
      affectedTests: data.staticAnalysis?.tests ?? null,
      historicalCoChanges: data.relatedFiles,
      warnings: data.warnings,
    });
  }
  async function select(
    input: z.infer<typeof contextSchema>,
    operation: "dependencies" | "dependents" | "tests" | "related",
  ) {
    const result = await context(input, operation !== "related");
    if (result.isError) return result;
    const data = JSON.parse(result.content[0].text);
    const index = data.staticAnalysis;
    const items =
      operation === "related"
        ? {
            dependencies: index?.dependencies ?? null,
            dependents: index?.dependents ?? null,
            tests: index?.tests ?? null,
            historicalCoChanges: data.relatedFiles ?? [],
            rankedFiles: rankFiles({
              dependencies: index?.dependencies,
              dependents: index?.dependents,
              tests: index?.tests,
              historicalCoChanges: data.relatedFiles,
            }),
            pullRequests: data.pullRequests ?? [],
            issues: data.issues ?? [],
          }
        : (index?.[operation] ?? null);
    return reply({
      repository: input.repository,
      path: input.path,
      sha: data.sha,
      operation,
      complete: false,
      sections: data.sections,
      items,
      timings: data.timings,
      cacheHit: index?.cached ?? null,
      warnings: data.warnings,
    });
  }
  return { inputSchema, contextSchema, history, context, impact, select };
}
export function registerFileIntelligence(server: McpServer, env: McpEnv) {
  const service = createFileIntelligence(env);
  for (const operation of [
    "dependencies",
    "dependents",
    "tests",
    "related",
  ] as const) {
    server.registerTool(
      "github_file_" + operation,
      {
        description:
          "Read file " +
          operation +
          " at an immutable revision; null means unavailable.",
        annotations,
        inputSchema: service.contextSchema.shape,
      },
      (input) => service.select(input, operation),
    );
  }
  server.registerTool(
    "github_file_history",
    {
      description: "Read file history and related GitHub evidence.",
      annotations,
      inputSchema: service.inputSchema,
    },
    service.history,
  );
  server.registerTool(
    "github_file_context",
    {
      description: "Read file context at an immutable revision.",
      annotations,
      inputSchema: service.contextSchema.shape,
    },
    (input) => service.context(input),
  );
  server.registerTool(
    "github_file_impact",
    {
      description:
        "Read potential affected files and tests; null means unavailable.",
      annotations,
      inputSchema: service.contextSchema.shape,
    },
    service.impact,
  );
}
