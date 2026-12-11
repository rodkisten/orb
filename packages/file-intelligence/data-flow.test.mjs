import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { analyzeBlockUsage } from "./data-flow.mjs";
import { createSymbolReferenceIndex } from "./symbol-references.mjs";

const ts = createRequire(
  new URL("../../apps/api/package.json", import.meta.url),
)("typescript");

function fixture(code) {
  const path = "/fixture/main.ts";
  const options = { noLib: true, noEmit: true };
  const host = ts.createCompilerHost(options);
  const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true);

  host.getSourceFile = (name) => (name === path ? file : undefined);

  const program = ts.createProgram([path], options, host);

  return { file, program, checker: program.getTypeChecker() };
}
test("tracks external writes and later reads", () => {
  const { file, checker } = fixture(
    "function f(items: number[]) { let total = 0; if (items.length) { total = items.length; } return total; }",
  );
  const fn = file.statements[0];
  const result = analyzeBlockUsage(
    ts,
    checker,
    fn.body.statements[1].thenStatement,
    fn,
  );

  assert.ok(result.inputs.includes("items"));
  assert.ok(result.externalWrites.includes("total"));
  assert.ok(result.outputs.includes("total"));
  assert.equal(result.complete, false);
});
test("flags property mutation and unknown calls", () => {
  const { file, checker } = fixture(
    "function f(obj: {x:number}, g:()=>void) { if (obj.x) { obj.x++; g(); } }",
  );
  const fn = file.statements[0];
  const result = analyzeBlockUsage(
    ts,
    checker,
    fn.body.statements[0].thenStatement,
    fn,
  );

  assert.ok(result.hazards.includes("property-mutation"));
  assert.ok(result.hazards.includes("unknown-call-effects"));
});
test("distinguishes shadowed functions by symbol identity", () => {
  const { file, program } = fixture(
    "function f() {} f(); function g() { function f() {} f(); }",
  );
  const query = createSymbolReferenceIndex(ts, program, "/fixture");
  const result = query(file.statements[0].name);

  assert.equal(result.total, 1);
  assert.equal(result.items[0].kind, "call");
});
