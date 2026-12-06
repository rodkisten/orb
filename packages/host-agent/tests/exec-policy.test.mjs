import assert from "node:assert/strict";
import test from "node:test";
import { HOST_EXECUTABLES, validateHostExecArgv } from "../src/exec-policy.mjs";

test("permits audited inspection and existing toolchains", () => {
  assert.ok(HOST_EXECUTABLES.includes("ls"));
  for (const argv of [
    ["ls"],
    ["ls", "-la"],
    ["pwd"],
    ["tree", "-a"],
    ["rg", "--files"],
    ["jq", ".", "data.json"],
    ["node", "--version"],
    ["cargo", "--version"],
    [
      "cargo",
      "test",
      "--manifest-path",
      "crates/rodlang/Cargo.toml",
      "--locked",
    ],
  ]) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("blocks traversal, arbitrary flags and unsupported executables", () => {
  for (const argv of [
    ["ls", "/etc"],
    ["cat", "../.ssh/id_rsa"],
    ["cargo", "test", "--manifest-path", "../outside/Cargo.toml"],
    ["rg", "--pre", "sh"],
    ["rg", "--files", "../"],
    ["find", ".", "-exec", "sh"],
    ["jq", "--rawfile", "secret", "/etc/passwd"],
    ["rg", "--files", "/etc"],
    ["node", "--version", "--eval", "id"],
    ["sh", "-c", "id"],
    ["ls", "--color=always"],
    ["ls", "-la", "--output"],
    ["ls", "a\0b"],
    ["ls", "x\ny"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});
