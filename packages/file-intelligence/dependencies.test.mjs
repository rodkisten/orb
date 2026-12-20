import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDependencyGraph,
  walkDependencies,
  discoverTests,
} from "./dependencies.mjs";

test("resolves aliases, reexports and indirect tests without revisiting cycles", () => {
  const graph = buildDependencyGraph(
    ["src/core.ts", "src/index.ts", "tests/core.test.ts", "other/core.spec.ts"],
    [
      { from: "src/index.ts", specifier: "./core.js" },
      { from: "src/core.ts", specifier: "./index" },
      { from: "tests/core.test.ts", specifier: "@/index" },
    ],
    { "@/": "src" },
  );
  assert.deepEqual(
    walkDependencies(graph, "src/core.ts").map((entry) => entry.path),
    ["src/index.ts", "tests/core.test.ts"],
  );
  const tests = discoverTests(graph, "src/core.ts");
  assert.equal(tests[0].distance, 2);
  assert.equal(tests[0].confirmed, true);
  assert.equal(tests[1].confirmed, false);
});

test("rejects traversal outside repository and reports unresolved references", () => {
  const graph = buildDependencyGraph(
    ["a.ts"],
    [{ from: "a.ts", specifier: "../a" }],
  );
  assert.equal(graph.unresolved.length, 1);
  assert.equal(graph.outgoing.get("a.ts").size, 0);
  assert.throws(() => walkDependencies(graph, "a.ts", "incoming", 6));
});
