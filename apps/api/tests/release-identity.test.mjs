import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { releaseIdentity } from "../src/release-identity.ts";

const sha = "a".repeat(40);

test("confirms an immutable release SHA", () => {
  assert.deepEqual(releaseIdentity(sha), {
    releaseSha: sha,
    releaseConfirmed: true,
  });
});

test("missing release identity is unconfirmed", () => {
  for (const value of [null, undefined, "", 123]) {
    assert.deepEqual(releaseIdentity(value), {
      releaseSha: null,
      releaseConfirmed: false,
    });
  }
});

test("rejects mutable and malformed release identities", () => {
  for (const value of [
    "main",
    "latest",
    "abc123",
    "A".repeat(40),
    "z".repeat(40),
    "a".repeat(41),
    `${sha}\n`,
  ]) {
    assert.equal(releaseIdentity(value).releaseConfirmed, false);
  }
});

test("deployment binds the Worker to its checked out SHA", () => {
  const source = readFileSync(
    new URL("../../../scripts/api-deploy.mjs", import.meta.url),
    "utf8",
  );

  assert.match(source, /['"]rev-parse['"]\s*,\s*['"]HEAD['"]/);
  assert.match(source, /ORB_RELEASE_SHA:\$\{releaseSha\}/);
  assert.match(source, /result\.releaseSha === releaseSha/);
  assert.match(source, /result\.releaseConfirmed === true/);
});

test("health responses expose identity without caching", () => {
  const source = readFileSync(
    new URL("../src/index.ts", import.meta.url),
    "utf8",
  );

  const start = source.search(/['"]\/health['"]/);
  assert.ok(start >= 0);

  const health = source.slice(start, start + 1000);

  assert.match(health, /ORB_RELEASE_SHA/);
  assert.match(health, /releaseIdentity/);
  assert.match(health, /['"]no-store['"]/);
});
