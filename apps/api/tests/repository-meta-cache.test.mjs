import test from "node:test";
import assert from "node:assert/strict";

import { registerRepositoryFoundation } from "../src/mcp/repository-foundation.ts";

const SHA = "a".repeat(40);
const TREE = "b".repeat(40);

// Fake D1 is not needed here; these tools only touch GitHub.
function fakeServer() {
  const tools = new Map();
  return {
    tools,
    registerTool(name, _config, handler) {
      tools.set(name, handler);
    },
  };
}

// Records every GitHub read so we can assert caching behaviour.
function installFetch(t, meta = { default_branch: "main", archived: false }) {
  const reads = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(url);
    reads.push(parsed.pathname + parsed.search);
    const path = parsed.pathname;
    if (path.includes("/pulls")) return Response.json([]);
    if (path.includes("/compare/"))
      return Response.json({ status: "ahead", ahead_by: 1, behind_by: 0 });
    if (path.includes("/git/ref/heads/") || path.includes("/git/refs/heads/"))
      return Response.json({ object: { sha: SHA } });
    if (path.includes("/git/trees/"))
      return Response.json({ truncated: false, tree: [] });
    if (path.includes("/actions/runs"))
      return Response.json({ workflow_runs: [] });
    if (path.endsWith("/commits/main")) return Response.json({ sha: SHA });
    // Repository root metadata (pathname === /repos/acme/repo).
    if (/\/repos\/acme\/repo$/.test(path)) return Response.json(meta);
    return Response.json({}, { status: 200 });
  });
  return reads;
}

const env = {
  ORB_CI_REPOSITORIES: "acme/repo",
  ORB_CI_READ_TOKEN: "test-token",
};

function setup() {
  const server = fakeServer();
  registerRepositoryFoundation(server, env);
  return server;
}

function metaReads(reads) {
  return reads.filter(
    (path) => path === "/repos/acme/repo" || path.endsWith("/repos/acme/repo"),
  );
}

test("repository_snapshot reuses cached metadata across calls", async (t) => {
  const reads = installFetch(t);
  const server = setup();
  const snapshot = server.tools.get("github_repository_snapshot");

  await snapshot({ repository: "acme/repo" });
  const afterFirst = metaReads(reads).length;
  await snapshot({ repository: "acme/repo" });
  const afterSecond = metaReads(reads).length;

  assert.equal(afterFirst, 1, "first call reads metadata once");
  assert.equal(afterSecond, afterFirst, "second call served from cache");
});

test("write paths always read metadata fresh (archived guard stays authoritative)", async (t) => {
  const reads = installFetch(t);
  const server = setup();
  const prepare = server.tools.get("github_prepare_change");
  const args = {
    repository: "acme/repo",
    branch: "feature/x",
    createBranch: false,
  };

  await prepare(args);
  const first = metaReads(reads).length;
  await prepare(args);
  const second = metaReads(reads).length;

  assert.equal(first, 1);
  assert.equal(second, 2, "prepare_change re-reads metadata every call");
});

test("a freshly archived repository still blocks prepare_change", async (t) => {
  const reads = installFetch(t);
  const server = setup();
  const prepare = server.tools.get("github_prepare_change");
  const args = {
    repository: "acme/repo",
    branch: "feature/x",
    createBranch: false,
  };

  const before = await prepare(args);
  assert.notEqual(before.isError, true);

  // The repository becomes archived after the first call.
  t.mock.method(globalThis, "fetch", async (url) => {
    reads.push(new URL(url).pathname);
    return Response.json({ default_branch: "main", archived: true });
  });
  const after = await prepare(args);
  assert.equal(after.isError, true);
  assert.match(after.content[0].text, /active repository/);
});
