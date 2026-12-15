import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../control.sh", import.meta.url), "utf8");

const artifact = source.split("  artifact)\n")[1]?.split("  logs)\n")[0];

test("artifact download is available", () => {
  assert.ok(artifact);
});

test("artifact output requires checksum verification", () => {
  const verification = artifact.indexOf("digest !== manifest.sha256");

  const output = artifact.indexOf("process.stdout.write(bytes)");

  assert.ok(verification >= 0);
  assert.ok(output > verification);
});

test("artifact download is bounded", () => {
  assert.match(artifact, /--max-filesize 8388608/);
  assert.match(artifact, /--max-time 30/);
});

test("artifact download does not accept a destination", () => {
  assert.match(artifact, /\[\[ \$# == 2 \]\]/);
  assert.doesNotMatch(artifact, /destination/);
  assert.doesNotMatch(artifact, /fchownSync/);
});

test("temporary files are removed on exit", () => {
  assert.match(artifact, /stage=\$\(mktemp -d\)/);
  assert.match(artifact, /trap .* EXIT/);
});
