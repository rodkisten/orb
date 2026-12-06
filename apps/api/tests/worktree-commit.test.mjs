import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  boundedJson,
  createWorktreeCommitHandler,
} from "../src/mcp/worktree-commit.ts";

test("shared publication handler rejects malformed input", async () => {
  const handler = createWorktreeCommitHandler({});
  const result = await handler({});
  assert.equal(result.isError, true);
  assert.match(JSON.stringify(result), /INVALID_WORKTREE_INPUT/);
});

test("bounded JSON accepts a valid object", async () => {
  const result = await boundedJson(new Response(JSON.stringify({ ok: true })));
  assert.deepEqual(result, { ok: true });
});

test("bounded JSON rejects arrays", async () => {
  await assert.rejects(
    boundedJson(new Response("[]")),
    /WORKTREE_INVALID_RESPONSE/,
  );
});

test("bounded JSON rejects oversized responses", async () => {
  await assert.rejects(
    boundedJson(new Response("x".repeat(4 * 1024 * 1024 + 1))),
    /WORKTREE_RESPONSE_LIMIT/,
  );
});

test("bounded JSON rejects missing bodies", async () => {
  await assert.rejects(
    boundedJson(new Response(null)),
    /WORKTREE_INVALID_RESPONSE/,
  );
});

test("MCP delegates publication to the shared handler", () => {
  const source = readFileSync(
    new URL("../src/mcp/worktrees.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /createWorktreeCommitHandler\(env\)/);
  assert.doesNotMatch(source, /createCommitBatchHandler/);
  assert.doesNotMatch(source, /prepareWorktreePublication/);
});

test("shared handler retains immutable publication", () => {
  const source = readFileSync(
    new URL("../src/mcp/worktree-commit.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /repositoryAllowed/);
  assert.match(source, /prepareWorktreePublication/);
  assert.match(source, /createCommitBatchHandler\(env,\s*prepared\.snapshot\)/);
});
