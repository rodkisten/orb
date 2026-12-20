import { githubToken } from "./github-auth";
import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
} from "./mcp/github-client";
import { repositoryAllowed } from "./mcp/shared";
import { GitCache } from "../../../core/efficiency/git-cache.ts";

type Env = Parameters<typeof githubToken>[0] & { ORB_CI_REPOSITORIES?: string };

/**
 * Cross-call cache for immutable recursive trees, which are addressed solely by
 * SHA and therefore never change. The `/commits/:ref` lookup is keyed by a
 * mutable ref and is never cached.
 */
const treeCache = new GitCache();

export async function filePathIndex(env: Env, repository: string, ref: string) {
  if (!repositoryAllowed(env, repository))
    throw new Error("Repository unavailable");
  const token = await githubToken(env);
  if (!token) throw new Error("GitHub credentials unavailable");
  const base = githubRepositoryUrl(repository);
  async function get(path: string) {
    const response = await githubFetch(base + path, {
      headers: githubHeaders(token!),
    });
    if (!response.ok) throw new Error("GitHub index unavailable");
    return response.json() as Promise<unknown>;
  }
  const revision = (await get("/commits/" + encodeURIComponent(ref))) as {
    sha?: string;
    commit?: { tree?: { sha?: string } };
  };
  const sha = revision.sha;
  const treeSha = revision.commit?.tree?.sha;
  if (
    !sha ||
    !treeSha ||
    !/^[a-f0-9]{40}$/.test(sha) ||
    !/^[a-f0-9]{40}$/.test(treeSha)
  )
    throw new Error("Invalid revision");
  const path = "/git/trees/" + treeSha + "?recursive=1";
  let tree = treeCache.get("tree", path) as
    | {
        truncated?: boolean;
        tree?: { path: string; type: string; mode: string }[];
      }
    | undefined;
  if (tree === undefined) {
    tree = (await get(path)) as {
      truncated?: boolean;
      tree?: { path: string; type: string; mode: string }[];
    };
    treeCache.set("tree", path, tree);
  }
  if (!Array.isArray(tree.tree)) throw new Error("Invalid tree");
  const paths = tree.tree
    .filter(
      (e) =>
        e.type === "blob" && e.mode !== "120000" && typeof e.path === "string",
    )
    .map((e) => e.path);
  return {
    sha,
    paths: paths.slice(0, 30000),
    complete: tree.truncated === false && paths.length <= 30000,
  };
}
