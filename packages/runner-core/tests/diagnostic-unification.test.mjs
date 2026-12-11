import test from "node:test";
import assert from "node:assert/strict";
import {
  compareUnifiedDiagnostics,
  normalizeTypeScript,
  unifyDiagnostics,
} from "../src/diagnostic-unification.mjs";

const finding = (line, message = "problem") => ({
  engine: "oxlint",
  rule: "complexity",
  file: "src/a.ts",
  line,
  column: 1,
  severity: "error",
  message,
});

test("detects new errors even when total count decreases", () => {
  const result = compareUnifiedDiagnostics(
    [finding(1), finding(2, "old"), finding(3, "removed")],
    [finding(1), finding(4, "new")],
  );

  assert.equal(result.persistent.length, 1);
  assert.equal(result.introduced.length, 1);
  assert.equal(result.resolved.length, 2);
});

test("matches a unique shifted diagnostic", () => {
  assert.equal(
    compareUnifiedDiagnostics([finding(1)], [finding(9)]).persistent[0]
      .confidence,
    "location-shift",
  );
});

test("does not guess between duplicate shifted diagnostics", () => {
  const result = compareUnifiedDiagnostics(
    [finding(1), finding(2)],
    [finding(8)],
  );

  assert.equal(result.ambiguous.length, 1);
  assert.equal(result.ambiguousBefore.length, 2);
  assert.equal(result.resolved.length, 0);
});

test("normalizes workspace compiler output", () => {
  const [d] = normalizeTypeScript(
    "apps/api typecheck: src/a.ts(2,3): error TS2322: incompatible",
  );

  assert.equal(d.file, "apps/api/src/a.ts");
  assert.equal(d.rule, "TS2322");
  assert.equal(d.line, 2);
});

test("deduplicates identical findings", () => {
  assert.equal(unifyDiagnostics([finding(1)], [finding(1)])[0].occurrences, 2);
});
