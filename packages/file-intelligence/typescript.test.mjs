import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { extractReferences, analyzeFileContext } from "./typescript.mjs";

const require = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
);
const ts = require("typescript");

test("extracts AST references without treating comments as imports", () => {
  const result = extractReferences(
    ts,
    "src/a.ts",
    '/* import "./fake" */\nexport { x } from "./b";\nimport type { T } from "./types";\nconst lazy = import("./lazy");\nimport(variable);',
  );
  assert.deepEqual(
    result.references.map((item) => item.specifier),
    ["./b", "./types", "./lazy"],
  );
  assert.equal(result.warnings[0].reason, "nonliteral_dynamic_import");
});

test("builds context from source and finds indirect tests", () => {
  const result = analyzeFileContext(ts, {
    path: "src/core.ts",
    aliases: { "@/": "src" },
    files: {
      "src/core.ts": "export const value = 1;",
      "src/index.ts": 'export { value } from "./core";',
      "tests/core.test.ts": 'import { value } from "@/index";',
    },
  });
  assert.equal(result.tests[0].distance, 2);
  assert.equal(result.complete, false);
  assert.equal(result.scopeComplete, true);
  assert.equal(result.safeToTransform, false);
});
