import { test } from "node:test";
import assert from "node:assert/strict";
import { reconcileFile, reconcileFiles } from "../src/worktrees/reconcile.mjs";

test("preserves remote-only edits", () => {
  assert.deepEqual(reconcileFile("a", "a", "b"), {
    status: "unchanged",
    content: "b",
  });
});

test("applies local-only edits", () => {
  assert.deepEqual(reconcileFile("a", "b", "a"), {
    status: "apply",
    content: "b",
  });
});

test("identical edits need no publication", () => {
  assert.equal(reconcileFile("a", "b", "b").status, "unchanged");
});

test("rejects divergent edits and delete-modify conflicts", () => {
  for (const [base, local, remote] of [
    ["a", "b", "c"],
    ["a", null, "b"],
    ["a", "b", null],
    [null, "a", "b"],
  ]) {
    assert.equal(reconcileFile(base, local, remote).status, "conflict");
  }
});

test("reconciles additions and deletions", () => {
  assert.deepEqual(
    reconcileFiles([
      { path: "new", base: null, local: "new", remote: null },
      { path: "old", base: "old", local: null, remote: "old" },
    ]),
    {
      status: "ready",
      conflicts: [],
      changes: [
        { path: "new", content: "new" },
        { path: "old", delete: true },
      ],
    },
  );
});

test("conflict prevents partial application", () => {
  assert.deepEqual(
    reconcileFiles([
      { path: "safe", base: "a", local: "b", remote: "a" },
      { path: "conflict", base: "a", local: "b", remote: "c" },
    ]),
    { status: "conflict", conflicts: ["conflict"], changes: [] },
  );
});

test("rejects duplicate paths", () => {
  const entry = { path: "a", base: "a", local: "b", remote: "a" };
  assert.throws(
    () => reconcileFiles([entry, entry]),
    /RECONCILE_DUPLICATE_PATH/,
  );
});
