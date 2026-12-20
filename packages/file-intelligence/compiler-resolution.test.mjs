import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { analyzeCompilerContext } from "./compiler-resolution.mjs";

const ts = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
)("typescript");

test("resolves inherited tsconfig paths in a virtual repository", () => {
  const result = analyzeCompilerContext(ts, {
    path: "src/core.ts",
    files: {
      "tsconfig.base.json": JSON.stringify({
        compilerOptions: {
          baseUrl: ".",
          paths: { "@/*": ["src/*"] },
          moduleResolution: "bundler",
          module: "esnext",
        },
      }),
      "tsconfig.json": '{"extends":"./tsconfig.base.json"}',
      "src/core.ts": "export const value = 1;",
      "src/core.test.ts": 'import { value } from "@/core";',
      "src/other.ts": 'import "missing-package";',
    },
  });
  assert.equal(result.tests[0].path, "src/core.test.ts");
  assert.equal(result.evidence[0].target, "src/core.ts");
  assert.equal(result.unresolved[0].specifier, "missing-package");
  assert.equal(result.complete, false);
});
