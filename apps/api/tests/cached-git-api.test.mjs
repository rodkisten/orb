import test from "node:test";
import assert from "node:assert/strict";

import { cachedGitApi, cachedGitRequest } from "../src/mcp/cached-git-api.ts";
import { GitCache } from "../../../core/efficiency/git-cache.ts";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

function spyApi() {
  const calls = [];
  const api = async (path, method = "GET", body) => {
    calls.push({ path, method, body });
    return { path };
  };
  return { api, calls };
}

test("caches immutable commit/tree/blob reads across calls", async () => {
  const { api, calls } = spyApi();
  const cached = cachedGitApi(api, new GitCache());

  await cached("/git/commits/" + SHA);
  await cached("/git/commits/" + SHA);
  await cached("/git/trees/" + SHA);
  await cached("/git/trees/" + SHA);
  await cached("/git/trees/" + SHA + "?recursive=1");
  await cached("/git/trees/" + SHA + "?recursive=1");
  await cached("/git/blobs/" + SHA);
  await cached("/git/blobs/" + SHA);

  assert.equal(
    calls.length,
    4,
    "one network call per distinct immutable object",
  );
});

test("different SHAs are cached independently", async () => {
  const { api, calls } = spyApi();
  const cached = cachedGitApi(api, new GitCache());
  await cached("/git/commits/" + SHA);
  await cached("/git/commits/" + OTHER);
  await cached("/git/commits/" + SHA);
  assert.equal(calls.length, 2);
});

test("never caches mutable lookups", async () => {
  const { api, calls } = spyApi();
  const cached = cachedGitApi(api, new GitCache());
  const mutable = [
    "/git/refs/heads/main",
    "/compare/" + SHA + "..." + OTHER,
    "/pulls?state=open",
    "",
  ];
  for (const path of mutable) {
    await cached(path);
    await cached(path);
  }
  assert.equal(calls.length, mutable.length * 2);
});

test("never caches writes or POSTs", async () => {
  const { api, calls } = spyApi();
  const cached = cachedGitApi(api, new GitCache());
  await cached("/git/refs", "POST", { sha: SHA });
  await cached("/git/refs", "POST", { sha: SHA });
  // A GET that carries a body is not treated as a cacheable read.
  await cached("/git/commits/" + SHA, "GET", { x: 1 });
  await cached("/git/commits/" + SHA, "GET", { x: 1 });
  assert.equal(calls.length, 4);
});

test("serves the cached value verbatim", async () => {
  const { api } = spyApi();
  const cached = cachedGitApi(api, new GitCache());
  const first = await cached("/git/commits/" + SHA);
  const second = await cached("/git/commits/" + SHA);
  assert.deepEqual(first, second);
  assert.equal(second.path, "/git/commits/" + SHA);
});

test("cachedGitRequest caches immutable reads for the (path, body?, method?) shape", async () => {
  const calls = [];
  const request = async (path, body, method) => {
    calls.push({ path, body, method });
    return { path };
  };
  const cached = cachedGitRequest(request, new GitCache());

  await cached("/git/commits/" + SHA);
  await cached("/git/commits/" + SHA);
  await cached("/git/blobs/" + SHA);
  await cached("/git/blobs/" + SHA);
  assert.equal(calls.length, 2);

  // Mutable ref lookups and writes always hit the origin.
  await cached("/commits/main");
  await cached("/commits/main");
  await cached("/git/refs", { sha: SHA }, "POST");
  await cached("/git/refs", { sha: SHA }, "POST");
  assert.equal(calls.length, 6);
});
