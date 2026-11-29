import { correlateFailures } from "../src/mcp/ci-fix-context.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { sourcePath, sourceExcerpt } from "../src/mcp/ci-fix-context.ts";

test("normalizes runner paths and rejects unsafe paths", () => {
  assert.equal(sourcePath("/home/runner/work/orb/orb/src/a.ts"), "src/a.ts");
  for (const path of [
    "../a.ts",
    "/etc/passwd",
    "src/../a.ts",
    ".env.local",
    "secret.pem",
  ])
    assert.equal(sourcePath(path), undefined);
});
test("returns bounded source around the reported line", () => {
  const source = Array.from({ length: 30 }, (_, i) => String(i + 1)).join("\n");
  assert.deepEqual(sourceExcerpt(source, 12), {
    start: 7,
    end: 17,
    text: source.split("\n").slice(6, 17).join("\n"),
  });
  assert.equal(sourceExcerpt(source, 31), undefined);
});

test("correlates repeated evidence without counting a job twice", () => {
  const item = {
    code: "TS2322",
    file: "src/a.ts",
    line: 4,
    message: "Bad type",
  };
  const groups = correlateFailures([
    { jobId: 1, evidence: [item, item] },
    { jobId: 2, evidence: [item] },
    { jobId: 3, evidence: [{ message: "Other failure" }] },
  ]);
  assert.deepEqual(groups[0].jobIds, [1, 2]);
  assert.equal(groups.length, 2);
});
