import assert from "node:assert/strict";
import { test } from "node:test";
import { searchLines } from "../src/mcp/code-search.ts";
test("returns literal matches with line, column and context", () => {
  const result = searchLines(
    "first\nimport { foo } from 'bar';\nlast",
    "{ foo }",
    true,
    5,
  );
  assert.equal(result[0].line, 2);
  assert.equal(result[0].column, 8);
  assert.match(result[0].context, /first/);
});
test("honors case and match limits without regex interpretation", () => {
  assert.equal(searchLines("Foo\nfoo\nfoo", "FOO", false, 2).length, 2);
  assert.equal(searchLines("Foo", "foo", true, 2).length, 0);
  assert.equal(searchLines("abc", ".*", true, 2).length, 0);
});
