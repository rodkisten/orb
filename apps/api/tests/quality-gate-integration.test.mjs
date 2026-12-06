import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const source = await readFile(
  new URL("../src/mcp/git.ts", import.meta.url),
  "utf8",
);

test("github_commit_batch validates the prepared candidate before its first ref update", () => {
  const gate = source.indexOf(
    "const gate = await candidateQualityGate({",
    source.indexOf("lastPreparedSha = commit.sha"),
  );
  const update = source.indexOf(
    'await api(refPath, "PATCH", { sha: commit.sha, force: false });',
  );
  assert.ok(gate > 0 && update > gate);
});

test("resumePrepared checks the candidate and never bypasses validation", () => {
  const start = source.indexOf('if (!dryRun && existing.state === "prepared")');
  const gate = source.indexOf(
    "const gate = await candidateQualityGate({",
    start,
  );
  const update = source.indexOf('await api(refPath, "PATCH", {', start);
  assert.ok(start > 0 && gate > start && update > gate);
});

test("format changes reprepare a distinct SHA before quality checks and publication", () => {
  const initial = source.indexOf(
    "const formatting = await candidateFormatGate({",
    source.indexOf("lastPreparedSha = commit.sha"),
  );
  const reprepareOffset = source
    .slice(initial)
    .search(
      /await journal\.reprepare\(\s*key,\s*digest,\s*commit\.sha,\s*formatted\.sha,?\s*\)/,
    );
  const reprepare = reprepareOffset < 0 ? -1 : initial + reprepareOffset;
  const gate = source.indexOf(
    "const gate = await candidateQualityGate({",
    initial,
  );
  assert.ok(initial > 0 && reprepare > initial && gate > reprepare);
  const resume = source.indexOf(
    "const formatting = await candidateFormatGate({",
  );
  const resumptionOffset = source
    .slice(resume)
    .search(
      /await journal\.reprepare\(\s*key,\s*digest,\s*existing\.commit_sha,\s*formatted\.sha,?\s*\)/,
    );
  const resumption = resumptionOffset < 0 ? -1 : resume + resumptionOffset;
  const resumeGate = source.indexOf(
    "const gate = await candidateQualityGate({",
    resume,
  );
  assert.ok(resume > 0 && resumption > resume && resumeGate > resumption);
});

test("a successful Quality Gate result cannot be reused after advancing HEAD", () => {
  assert.match(
    source,
    /if \(snapshot \|\| gatedCandidate\)[\s\S]*?ORB_QUALITY_GATE_REPREPARE_REQUIRED/,
  );
});
