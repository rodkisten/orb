import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const source = await readFile(new URL("../src/mcp/git.ts", import.meta.url), "utf8");

test("github_commit_batch validates the prepared candidate before its first ref update", () => {
  const gate = source.indexOf("const gate = await candidateQualityGate({", source.indexOf("lastPreparedSha = commit.sha"));
  const update = source.indexOf('await api(refPath, "PATCH", { sha: commit.sha, force: false });');
  assert.ok(gate > 0 && update > gate);
});

test("resumePrepared checks the candidate and never bypasses validation", () => {
  const start = source.indexOf('if (resumePrepared && existing.state === "prepared")');
  const gate = source.indexOf("const gate = await candidateQualityGate({", start);
  const update = source.indexOf('await api(refPath, "PATCH", {', start);
  assert.ok(start > 0 && gate > start && update > gate);
});

test("a successful Quality Gate result cannot be reused after advancing HEAD", () => {
  assert.match(source, /if \(gatedCandidate\)[\s\S]*?ORB_QUALITY_GATE_REPREPARE_REQUIRED/);
});
