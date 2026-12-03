import assert from "node:assert/strict";
import { test } from "node:test";
import { candidateQualityGate, verifyGateProof } from "../src/mcp/quality-gate-runtime.ts";

const sha = "a".repeat(40), repo = "rodkisten/orb";
const id = "11111111-1111-4111-8111-111111111111";
const jobs = [{ name: "test", task: "test", id }];
const proof = (overrides = {}) => ({
  id, repository: repo, sha, task: "test", state: "succeeded",
  result: { status: "succeeded", exitCode: 0 }, ...overrides,
});

test("verify running, failed, successful, and failed-result states", () => {
  assert.equal(verifyGateProof(jobs, [proof()], repo, sha), "passed");
  assert.equal(verifyGateProof(jobs, [proof({ state: "running", result: null })], repo, sha), "pending");
  assert.equal(verifyGateProof(jobs, [proof({ state: "failed" })], repo, sha), "failed");
  assert.equal(verifyGateProof(jobs, [proof({ result: { status: "failed", exitCode: 1 } })], repo, sha), "failed");
});

test("reject cross-SHA, cross-repository, wrong task and wrong job ID proofs", () => {
  for (const patch of [
    { sha: "b".repeat(40) }, { task: "build" }, { repository: "other/repo" },
    { id: "22222222-2222-4222-8222-222222222222" },
  ]) assert.throws(() => verifyGateProof(jobs, [proof(patch)], repo, sha), /PROOF_MISMATCH/);
  assert.throws(() => verifyGateProof(jobs, [], repo, sha), /PROOF_MISMATCH/);
});

const api = (config) => async (path) => {
  if (path.startsWith("/git/commits/")) return { tree: { sha } };
  if (path.startsWith("/git/trees/")) return {
    tree: config === null ? [] : [{ path: ".orb.yml", mode: "100644", type: "blob", sha }],
  };
  return { encoding: "base64", size: config.length, content: btoa(config) };
};

test("repo without .orb.yml keeps its original commit path", async () => {
  const gate = await candidateQualityGate({
    api: api(null), runner: {}, repository: repo, sha, changedPaths: ["index.ts"],
  });
  assert.equal(gate.state, "unconfigured");
});

test("configured candidate requires operation ID before queueing jobs", async () => {
  await assert.rejects(candidateQualityGate({
    api: api("version: 1\nextends: orb:typescript/pnpm\n"),
    runner: {}, repository: repo, sha, changedPaths: ["index.ts"],
  }), /OPERATION_ID_REQUIRED/);
});

test("invalid candidate config blocks publication", async () => {
  await assert.rejects(candidateQualityGate({
    api: api("version: 1\nunknown: true\n"),
    runner: {}, repository: repo, sha, changedPaths: [".orb.yml"],
  }), /ORB_QUALITY_GATE_INVALID_CONFIG/);
});
