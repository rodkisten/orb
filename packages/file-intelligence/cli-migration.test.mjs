import test from "node:test";
import assert from "node:assert/strict";
import { planNativeMigration } from "./cli-migration.mjs";

test("proposes known options but blocks automatic rewriting", () => {
  const result = planNativeMigration({
    version: 1,
    path: "cli.ts",
    complete: false,
    safeToRewrite: false,
    warnings: [],
    entries: [
      {
        kind: "option",
        name: "--format",
        valueType: "string",
        confidence: "inferred",
      },
      {
        kind: "option",
        name: "--apply",
        valueType: "unknown",
        confidence: "inferred",
      },
    ],
  });
  assert.equal(result.safeToWrite, false);
  assert.match(result.proposedCode, /"format"/);
  assert.doesNotMatch(result.proposedCode, /"apply"/);
  assert.equal(result.blockers.length, 2);
});
