import assert from "node:assert/strict";
import { test } from "node:test";
import { validateFormatPayload } from "../src/mcp/quality-gate-format.ts";

const payload = (items) => JSON.stringify(items);
test("accepts bounded formatter results for explicitly changed files", () => {
  assert.deepEqual(
    validateFormatPayload(
      payload([{ path: "src/main.ts", content: "const x = 1;\n" }]),
      ["src/main.ts"],
    ),
    [{ path: "src/main.ts", content: "const x = 1;\n" }],
  );
  assert.deepEqual(validateFormatPayload("[]", ["src/main.ts"]), []);
});

test("rejects unauthorized, duplicated and unsafe file paths", () => {
  for (const path of [
    "other.ts",
    "../evil.ts",
    "/root.ts",
    "src/../../evil.ts",
    ".git/config",
    "src//x.ts",
    "src\\x.ts",
    "src/\u0000.ts",
  ]) {
    assert.throws(
      () =>
        validateFormatPayload(payload([{ path, content: "x" }]), [
          "src/main.ts",
        ]),
      /ORB_QUALITY_GATE_FORMAT_/,
    );
  }
  assert.throws(
    () =>
      validateFormatPayload(
        payload([
          { path: "src/main.ts", content: "x" },
          { path: "src/main.ts", content: "y" },
        ]),
        ["src/main.ts"],
      ),
    /DUPLICATE_PATH/,
  );
});

test("rejects excessive content, malformed JSON and extra properties", () => {
  const path = "src/main.ts",
    allowed = [path];
  for (const input of [
    "not-json",
    "{}",
    payload([{ path, content: "x", mode: "100755" }]),
    payload([{ path, content: "x".repeat(262145) }]),
    payload([{ path, content: "x\u0000y" }]),
    payload(Array.from({ length: 51 }, () => ({ path, content: "x" }))),
  ])
    assert.throws(
      () => validateFormatPayload(input, allowed),
      /ORB_QUALITY_GATE_FORMAT_/,
    );
});

test("protected files are rejected even if explicitly listed in the commit", () => {
  for (const path of [
    ".orb.yml",
    "pnpm-lock.yaml",
    "nested/package-lock.json",
    "npm-shrinkwrap.json",
    ".GIT/test.ts",
    "script.sh",
  ]) {
    assert.throws(
      () =>
        validateFormatPayload(payload([{ path, content: "changed" }]), [path]),
      /UNAUTHORIZED_PATH/,
    );
  }
});
