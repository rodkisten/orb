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
    ["ls", "--color=unsupported"],
    ["ls", "-la", "--output"],
    ["ls", "a\0b"],
    ["ls", "x\ny"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test("accepts package script shorthand and custom names", () => {
  for (const argv of [
    ["pnpm", "typecheck"],
    ["pnpm", "build"],
    ["pnpm", "format"],
    ["pnpm", "lint"],
    ["pnpm", "quality:check"],
    ["pnpm", "format:ox:check"],
    ["pnpm", "custom-script"],
    ["pnpm", "test:integration"],
    ["pnpm", "run", "custom-script"],
    ["yarn", "typecheck"],
    ["yarn", "build"],
    ["yarn", "quality:check"],
    ["npm", "run", "custom-script"],
  ]) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("shorthand preserves existing administrative restrictions", () => {
  for (const argv of [
    ["pnpm", "install", "example"],
    ["pnpm", "add", "example"],
    ["pnpm", "exec", "sh"],
    ["pnpm", "dlx", "example"],
    ["pnpm", "publish"],
    ["pnpm", "config", "set", "key", "value"],
    ["yarn", "add", "example"],
    ["yarn", "publish"],
    ["pnpm", "../outside"],
    ["pnpm", "/bin/sh"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test("supports pnpm workspace script selectors", () => {
  for (const argv of [
    ["pnpm", "--filter", "@orb/api", "typecheck"],
    ["pnpm", "--filter=@orb/api", "typecheck"],
    ["pnpm", "-F", "@orb/api", "build"],
    ["pnpm", "-r", "typecheck"],
    ["pnpm", "-r", "--if-present", "typecheck"],
    ["pnpm", "--recursive", "build"],
    ["pnpm", "-w", "typecheck"],
    ["pnpm", "--workspace-root", "run", "build"],
    ["pnpm", "--filter", "@orb/api", "--filter", "@orb/media-api", "test"],
    ["pnpm", "--filter", "@orb/api", "run", "quality:check"],
  ]) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("workspace selectors preserve administrative restrictions", () => {
  for (const argv of [
    ["pnpm", "--filter", "@orb/api", "install"],
    ["pnpm", "-r", "publish"],
    ["pnpm", "-r", "exec", "sh"],
    ["pnpm", "--filter", "../outside", "build"],
    ["pnpm", "--filter", "/etc", "build"],
    ["pnpm", "--filter"],
    ["pnpm", "-r"],
    ["pnpm", "--filter", "@orb/api", "--config.script-shell=bash", "test"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test("supports common development toolchain options", () => {
  for (const argv of [
    ["pnpm", "run", "test", "--", "--coverage"],
    ["pnpm", "run", "lint", "--fix"],
    ["pnpm", "run", "build", "--mode", "production"],
    ["npm", "run", "test", "--", "--coverage"],
    ["yarn", "run", "test", "--coverage"],
    ["bun", "test", "--coverage"],
    ["cargo", "test", "-p", "rodlang"],
    ["cargo", "test", "--", "--nocapture"],
    ["cargo", "clippy", "--", "-D", "warnings"],
    ["cargo", "fmt", "--all", "--check"],
    ["go", "test", "-coverprofile=coverage.out", "./..."],
    ["python3", "--version"],
    ["python3", "-m", "pytest"],
    ["tsc", "-p", "tsconfig.json", "--noEmit"],
    ["vitest", "run", "--coverage"],
    ["git", "diff", "--check"],
    ["git", "stash", "list"],
    ["git", "worktree", "list"],
  ]) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("development extensions retain restricted operations", () => {
  for (const argv of [
    ["git", "stash", "drop"],
    ["git", "worktree", "remove", "other"],
    ["python3", "-m", "http.server"],
    ["python3", "-c", "print(1)"],
    ["cargo", "publish"],
    ["cargo", "test", "--", "--unknown"],
    ["cargo", "clippy", "--", "--unknown"],
    ["pnpm", "publish"],
    ["npm", "install", "example"],
    ["sudo", "ls"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test("supports quality inspection and npm workspace scripts", () => {
  for (const argv of [
    ["oxlint", "src/"],
    ["oxlint", "--type-aware", "src/"],
    ["oxlint", "--type-check", "src/"],
    ["oxlint", "--version"],
    ["oxfmt", "--check", "src/"],
    ["oxfmt", "--version"],
    ["npm", "--workspace", "@orb/api", "run", "build"],
    ["npm", "-w", "@orb/api", "run", "typecheck"],
    ["ls", "--color=always"],
    ["ls", "--color=auto", "src/"],
  ]) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("quality inspection preserves path restrictions", () => {
  for (const argv of [
    ["oxlint", "../outside"],
    ["oxlint", "/etc"],

    ["oxfmt", "--check", "../outside"],
    ["npm", "--workspace", "../outside", "run", "build"],
    ["npm", "--workspace", "@orb/api", "install"],
    ["ls", "--color=invalid"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});

test("quality tools support local development writes", () => {
  const commands = [
    ["oxlint", "--fix", "src/"],
    ["oxfmt", "src/"],
    ["oxfmt", "--write", "src/"],
  ];
  for (const argv of commands) {
    assert.equal(validateHostExecArgv(argv), true, JSON.stringify(argv));
  }
});

test("permits explicit path-scoped git commits", () => {
  assert.equal(
    validateHostExecArgv([
      "git",
      "commit",
      "-m",
      "fix(build): normalize Go module metadata",
      "--",
      "go.mod",
      "go.sum",
    ]),
    true,
  );
  for (const argv of [
    ["git", "commit", "-m", "message"],
    ["git", "commit", "-m", "message", "--", "../outside"],
    ["git", "commit", "-m", "message", "--", "/etc/passwd"],
    ["git", "commit", "--amend", "-m", "message", "--", "go.mod"],
  ]) {
    assert.equal(validateHostExecArgv(argv), false, JSON.stringify(argv));
  }
});
