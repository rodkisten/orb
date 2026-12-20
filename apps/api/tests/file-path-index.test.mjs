import test from "node:test";
import assert from "node:assert/strict";

import { filePathIndex } from "../src/file-path-index.ts";

const TREE_SHA = "c".repeat(40);
const COMMIT_SHA = "d".repeat(40);

function installFetch(t, commitSha = COMMIT_SHA) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    calls.push(url);
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/commits/main")) {
      return Response.json({
        sha: commitSha,
        commit: { tree: { sha: TREE_SHA } },
      });
    }
    if (parsed.pathname.includes("/git/trees/")) {
      return Response.json({
        truncated: false,
        tree: [
          { path: "src/a.ts", type: "blob", mode: "100644" },
          { path: "src/link", type: "blob", mode: "120000" },
          { path: "src", type: "tree", mode: "040000" },
        ],
      });
    }
    return new Response("unexpected", { status: 500 });
  });
  return calls;
}

const env = {
  ORB_CI_REPOSITORIES: "acme/repo",
  ORB_CI_READ_TOKEN: "test-token",
};

test("caches the recursive tree across calls but re-reads the ref", async (t) => {
  const calls = installFetch(t);
  const first = await filePathIndex(env, "acme/repo", "main");
  const second = await filePathIndex(env, "acme/repo", "main");

  const trees = calls.filter((url) => url.includes("/git/trees/"));
  const commits = calls.filter((url) => url.includes("/commits/"));
  assert.equal(trees.length, 1, "tree fetched once");
  assert.equal(commits.length, 2, "mutable ref is never cached");

  assert.deepEqual(first, second);
  assert.deepEqual(first.paths, ["src/a.ts"]);
  assert.equal(first.complete, true);
});

test("reports incomplete when the tree is truncated", async (t) => {
  // Distinct tree SHA: the cache is module-level and content-addressed by SHA.
  const TRUNCATED_TREE = "e".repeat(40);
  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith("/commits/truncated-ref")) {
      return Response.json({
        sha: COMMIT_SHA,
        commit: { tree: { sha: TRUNCATED_TREE } },
      });
    }
    return Response.json({
      truncated: true,
      tree: [{ path: "a", type: "blob", mode: "100644" }],
    });
  });
  const result = await filePathIndex(env, "acme/repo", "truncated-ref");
  assert.equal(result.complete, false);
  assert.deepEqual(result.paths, ["a"]);
});
