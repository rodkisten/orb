import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import {
  buildCompilerIndex,
  queryCompilerIndex,
} from "./compiler-resolution.mjs";
const require = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const ts = require("typescript");
test("one compiled graph supports multiple paths and depths", () => {
  const index = buildCompilerIndex(ts, {
    "a.ts": "export const a = 1",
    "b.ts": "import { a } from './a'; export { a }",
    "c.test.ts": "import './b'",
  });
  assert.deepEqual(
    queryCompilerIndex(index, "a.ts", 1).dependents.map((x) => x.path),
    ["b.ts"],
  );
  assert.deepEqual(
    queryCompilerIndex(index, "a.ts", 2).tests.map((x) => x.path),
    ["c.test.ts"],
  );
  assert.deepEqual(
    queryCompilerIndex(index, "b.ts", 1).dependencies.map((x) => x.path),
    ["a.ts"],
  );
  assert.throws(
    () => queryCompilerIndex(index, "missing.ts"),
    /Target file unavailable/,
  );
});
