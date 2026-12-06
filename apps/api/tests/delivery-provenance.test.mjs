import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import {
  verifyProvenance,
  selectProvenanceArtifact,
  verifyProvenanceArchive,
  decodeProvenance,
} from "../src/mcp/delivery-provenance.ts";

const target = {
  repository: "rodkisten/orb",
  sha: "a".repeat(40),
  branch: "main",
  ci: {
    workflowId: 11,
    runId: 22,
    attempt: 2,
  },
  deploy: {
    workflow: "deploy.yml",
    runId: 33,
    attempt: 3,
  },
};

const proof = { version: 1, ...target };
const name = "deployment-provenance-33-3";
const bytes = new TextEncoder().encode(JSON.stringify(proof));

const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");

const artifact = {
  id: 44,
  name,
  expired: false,
  size_in_bytes: bytes.length,
  digest,
  workflow_run: { id: 33 },
};

const inventory = (...artifacts) => ({
  total_count: artifacts.length,
  artifacts,
});

test("accepts exact immutable provenance", () => {
  assert.equal(verifyProvenance(target, proof).confirmed, true);
});

for (const [label, changed] of [
  ["repository", { repository: "other/orb" }],
  ["commit", { sha: "b".repeat(40) }],
  ["branch", { branch: "develop" }],
  ["CI workflow", { ci: { ...target.ci, workflowId: 99 } }],
  ["CI run", { ci: { ...target.ci, runId: 99 } }],
  ["CI attempt", { ci: { ...target.ci, attempt: 1 } }],
  [
    "deploy workflow",
    {
      deploy: { ...target.deploy, workflow: "other.yml" },
    },
  ],
  [
    "deploy run",
    {
      deploy: { ...target.deploy, runId: 99 },
    },
  ],
  [
    "deploy attempt",
    {
      deploy: { ...target.deploy, attempt: 2 },
    },
  ],
]) {
  test(`rejects mismatched ${label}`, () => {
    assert.equal(
      verifyProvenance(target, { ...proof, ...changed }).confirmed,
      false,
    );
  });
}

test("rejects unknown provenance versions", () => {
  assert.equal(
    verifyProvenance(target, { ...proof, version: 2 }).confirmed,
    false,
  );
});

test("rejects additional provenance fields", () => {
  assert.equal(
    verifyProvenance(target, { ...proof, token: "unexpected" }).confirmed,
    false,
  );
});

test("selects exactly one authenticated inventory artifact", () => {
  const result = selectProvenanceArtifact(target, name, inventory(artifact));
  assert.equal(result.confirmed, true);
  assert.equal(result.artifact.id, 44);
});

for (const [label, value] of [
  ["expired", inventory({ ...artifact, expired: true })],
  [
    "foreign run",
    inventory({
      ...artifact,
      workflow_run: { id: 99 },
    }),
  ],
  [
    "oversized",
    inventory({
      ...artifact,
      size_in_bytes: 2 * 1024 * 1024,
    }),
  ],
  ["duplicate", inventory(artifact, artifact)],
  ["missing", inventory()],
  ["missing digest", inventory({ ...artifact, digest: undefined })],
  [
    "incomplete inventory",
    {
      total_count: 2,
      artifacts: [artifact],
    },
  ],
]) {
  test(`rejects ${label} artifact evidence`, () => {
    assert.equal(
      selectProvenanceArtifact(target, name, value).confirmed,
      false,
    );
  });
}

test("ignores unrelated artifacts without digests", () => {
  assert.equal(
    selectProvenanceArtifact(
      target,
      name,
      inventory({ name: "other" }, artifact),
    ).confirmed,
    true,
  );
});

test("verifies SHA-256 archive integrity", async () => {
  assert.equal(await verifyProvenanceArchive(bytes, digest), true);
});

test("rejects tampered archive", async () => {
  const modified = new Uint8Array(bytes);
  modified[0] ^= 1;

  assert.equal(await verifyProvenanceArchive(modified, digest), false);
});

test("rejects oversized archives", async () => {
  assert.equal(
    await verifyProvenanceArchive(new Uint8Array(2 * 1024 * 1024), digest),
    false,
  );
});

test("decodes bounded UTF-8 JSON", () => {
  assert.equal(decodeProvenance(target, bytes).confirmed, true);
});

test("rejects invalid UTF-8", () => {
  assert.equal(
    decodeProvenance(target, new Uint8Array([255])).confirmed,
    false,
  );
});

test("rejects oversized provenance JSON", () => {
  assert.equal(
    decodeProvenance(target, new Uint8Array(17000)).confirmed,
    false,
  );
});

test("rejects malformed JSON", () => {
  assert.equal(
    decodeProvenance(target, new TextEncoder().encode("{")).confirmed,
    false,
  );
});
