import test from "node:test";
import assert from "node:assert/strict";
import { applySourceEdits } from "./cli-edits.mjs";

test("preserves surrounding comments and whitespace", () => {
  const source = "// keep\nconst x = 1;\n";
  assert.equal(
    applySourceEdits(source, [
      { start: 18, end: 19, expected: "1", replacement: "2" },
    ]),
    "// keep\nconst x = 2;\n",
  );
});
test("rejects stale and overlapping edits", () => {
  assert.throws(
    () =>
      applySourceEdits("abc", [
        { start: 0, end: 1, expected: "z", replacement: "x" },
      ]),
    /Stale/,
  );
  assert.throws(
    () =>
      applySourceEdits("abc", [
        { start: 0, end: 2, expected: "ab", replacement: "x" },
        { start: 1, end: 3, expected: "bc", replacement: "y" },
      ]),
    /overlapping/,
  );
});
