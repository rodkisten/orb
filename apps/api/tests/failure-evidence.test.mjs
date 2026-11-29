import assert from "node:assert/strict";
import { test } from "node:test";
import { failureEvidence } from "../src/mcp/failure-evidence.ts";

test("extracts TypeScript location and strips timestamps and ANSI", () => {
  const result = failureEvidence(
    "2026-11-29T01:06:55.123Z \x1b[31msrc/main.ts(12,4): error TS2322: Bad type\x1b[0m",
  );
  assert.equal(result[0].file, "src/main.ts");
  assert.equal(result[0].line, 12);
  assert.equal(result[0].column, 4);
  assert.equal(result[0].code, "TS2322");
});

test("prioritizes module errors over generic runner failures", () => {
  const result = failureEvidence(
    "##[error]Process completed with exit code 1\nError [ERR_MODULE_NOT_FOUND]: missing\nError [ERR_MODULE_NOT_FOUND]: missing",
  );
  assert.equal(result[0].kind, "module_resolution");
  assert.equal(result.length, 2);
});

test("ignores normal logs and bounds output", () => {
  assert.deepEqual(
    failureEvidence("Installing dependencies\nBuild complete"),
    [],
  );
  assert.equal(
    failureEvidence(
      Array.from({ length: 40 }, (_, i) => "Error: " + i).join("\n"),
    ).length,
    8,
  );
});
