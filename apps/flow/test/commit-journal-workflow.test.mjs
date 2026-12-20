import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCommitJournalWorkflow,
  assembleResult,
  resolveCommitJournalInput,
} from "../src/commit-journal-workflow.ts";
import { commitJournalInputSchema } from "../src/contracts.ts";
import { assertPublishedMatchesGate } from "../src/step-validators.ts";

const baseInput = {
  repository: "rodkisten/orb",
  branch: "main",
  expectedHeadSha: "a".repeat(40),
  message: "commit",
  files: [{ path: "README.md", content: "hi" }],
};

// Minimal fake client that records task definitions and lets a test invoke the
// captured step functions. No engine involved.
function fakeClient() {
  const tasks = new Map();
  const workflow = {
    name: "",
    task(opts) {
      tasks.set(opts.name, opts);

      return { name: opts.name };
    },
  };

  return {
    tasks,
    workflow() {
      return workflow;
    },
  };
}

function ctx(overrides = {}) {
  return {
    abortController: new AbortController(),
    logger: { info() {} },
    parentOutput: async () => overrides.parent,
    ...overrides,
  };
}

test("gate rejects a candidate the quality gate did not pass", async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => ({
      commitSha: "b".repeat(40),
      passed: false,
      rebased: false,
      effectiveHeadSha: "a".repeat(40),
      formatSkipped: false,
      failureCode: "QUALITY_GATE_FAILED",
    }),
    publish: async () => assert.fail("must not publish"),
    deploy: async () => assert.fail("must not deploy"),
  };
  const built = buildCommitJournalWorkflow(client, bridge);

  assert.equal(built.gate.name, "gate");
  await assert.rejects(
    client.tasks.get("gate").fn(baseInput, ctx()),
    (error) => error.code === "QUALITY_GATE_FAILED",
  );
});

test("publish runs only after a passed gate and must match its SHA", async () => {
  const client = fakeClient();

  let published = 0;

  const bridge = {
    gate: async () => ({
      commitSha: "b".repeat(40),
      passed: true,
      rebased: false,
      effectiveHeadSha: "a".repeat(40),
      formatSkipped: false,
    }),
    publish: async () => {
      published++;
      // Wrong SHA: must be rejected by assertPublishedMatchesGate.
      return { sha: "c".repeat(40), reachable: true };
    },
    deploy: async () => assert.fail("must not deploy"),
  };

  buildCommitJournalWorkflow(client, bridge);

  const gated = await client.tasks.get("gate").fn(baseInput, ctx());

  await assert.rejects(
    client.tasks.get("publish").fn(baseInput, ctx({ parent: gated })),
    (error) => error.code === "PUBLISH_CANDIDATE_MISMATCH",
  );
  assert.equal(published, 1);
});

test("publish succeeds when the SHA matches the gate candidate", async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => ({
      commitSha: "b".repeat(40),
      passed: true,
      rebased: false,
      effectiveHeadSha: "a".repeat(40),
      formatSkipped: false,
    }),
    publish: async () => ({
      sha: "b".repeat(40),
      reachable: true,
      url: "https://x/y",
    }),
    deploy: async () => ({ confirmed: false, rollback: false }),
  };

  buildCommitJournalWorkflow(client, bridge);

  const gated = await client.tasks.get("gate").fn(baseInput, ctx());
  const result = await client.tasks
    .get("publish")
    .fn(baseInput, ctx({ parent: gated }));

  assert.equal(result.sha, "b".repeat(40));
  assert.equal(result.reachable, true);
});

test("deploy is skipped when input.deploy is false", async () => {
  const client = fakeClient();
  const bridge = {
    gate: async () => assert.fail(),
    publish: async () => assert.fail(),
    deploy: async () => assert.fail("must not deploy"),
  };

  buildCommitJournalWorkflow(client, bridge);

  const published = { sha: "b".repeat(40), reachable: true };
  const out = await client.tasks
    .get("deploy")
    .fn({ ...baseInput, deploy: false }, ctx({ parent: published }));

  assert.deepEqual(out, { confirmed: false, rollback: false });
});

test("contract rejects unknown fields and invalid SHA", () => {
  assert.equal(commitJournalInputSchema.safeParse(baseInput).success, true);
  assert.equal(
    commitJournalInputSchema.safeParse({ ...baseInput, evil: 1 }).success,
    false,
  );
  assert.equal(
    commitJournalInputSchema.safeParse({ ...baseInput, expectedHeadSha: "xyz" })
      .success,
    false,
  );
});

test("assertPublishedMatchesGate enforces equality", () => {
  assert.doesNotThrow(() => assertPublishedMatchesGate("a", "a"));
  assert.throws(
    () => assertPublishedMatchesGate("a", "b"),
    /PUBLISH_CANDIDATE_MISMATCH/,
  );
});

test("assembleResult composes a structured result", () => {
  const input = commitJournalInputSchema.parse({
    ...baseInput,
    operationId: "operation-123",
    deploy: true,
  });
  const result = assembleResult(
    input,
    { commitSha: "b".repeat(40) },
    { sha: "b".repeat(40), reachable: true, url: "https://x/y" },
    { confirmed: true, deployedSha: "b".repeat(40) },
  );

  assert.equal(result.operationId, "operation-123");
  assert.equal(result.published, true);
  assert.equal(result.deployed, true);
  assert.equal(result.deployedSha, "b".repeat(40));
});

test("operation identity is stable across retries and changes with commit intent", () => {
  const a = resolveCommitJournalInput({ ...baseInput, correlationId: "first" });
  const b = resolveCommitJournalInput({
    ...baseInput,
    correlationId: "second",
    deadlineSeconds: 60,
  });

  assert.match(a.operationId, /^flow-[a-f0-9]{64}$/);
  assert.equal(a.operationId, b.operationId);
  assert.notEqual(
    a.operationId,
    resolveCommitJournalInput({ ...baseInput, message: "different" })
      .operationId,
  );
  assert.equal(
    resolveCommitJournalInput({ ...baseInput, operationId: "explicit-123" })
      .operationId,
    "explicit-123",
  );
});

test("gate, publish and deploy reuse one operation identity", async () => {
  const client = fakeClient();
  const seen = [];
  const sha = "b".repeat(40);
  const bridge = {
    gate: async (input) => {
      seen.push(input.operationId);

      return { commitSha: sha, passed: true, effectiveHeadSha: "a".repeat(40) };
    },
    publish: async (input) => {
      seen.push(input.operationId);

      return { sha, reachable: true };
    },
    deploy: async (input) => {
      seen.push(input.operationId);

      return { confirmed: true, deployedSha: sha };
    },
  };

  buildCommitJournalWorkflow(client, bridge);

  const input = { ...baseInput, deploy: true };
  const gate = await client.tasks.get("gate").fn(input, ctx());
  const published = await client.tasks
    .get("publish")
    .fn(input, ctx({ parent: gate }));
  const deployed = await client.tasks
    .get("deploy")
    .fn(input, ctx({ parent: published }));

  assert.equal(deployed.confirmed, true);
  assert.equal(new Set(seen).size, 1);
  assert.match(seen[0], /^flow-/);
});

test("dry run never invokes publish or deploy even with deploy requested", async () => {
  const client = fakeClient();
  const sha = "b".repeat(40);

  buildCommitJournalWorkflow(client, {
    gate: async () => ({
      commitSha: sha,
      passed: true,
      effectiveHeadSha: "a".repeat(40),
    }),
    publish: async () => assert.fail("dry run must not publish"),
    deploy: async () => assert.fail("dry run must not deploy"),
  });

  const input = { ...baseInput, dryRun: true, deploy: true };
  const gate = await client.tasks.get("gate").fn(input, ctx());
  const published = await client.tasks
    .get("publish")
    .fn(input, ctx({ parent: gate }));
  const deployed = await client.tasks
    .get("deploy")
    .fn(input, ctx({ parent: published }));
  const result = assembleResult(
    commitJournalInputSchema.parse(input),
    gate,
    published,
    deployed,
  );

  assert.equal(published.reachable, false);
  assert.equal(result.published, false);
  assert.equal(result.deployed, false);
  assert.equal(result.reachable, false);
});

test("unpassed gates and unreachable commits fail closed before deployment", async () => {
  const client = fakeClient();
  const sha = "b".repeat(40);

  let publications = 0;

  buildCommitJournalWorkflow(client, {
    gate: async () => assert.fail(),
    publish: async () => {
      publications++;

      return { sha, reachable: false };
    },
    deploy: async () => assert.fail("unreachable candidate must not deploy"),
  });

  const gate = {
    commitSha: sha,
    passed: true,
    effectiveHeadSha: "a".repeat(40),
  };

  await assert.rejects(
    client.tasks
      .get("publish")
      .fn(baseInput, ctx({ parent: { ...gate, passed: false } })),
    /QUALITY_GATE_FAILED/,
  );
  assert.equal(publications, 0);
  await assert.rejects(
    client.tasks.get("publish").fn(baseInput, ctx({ parent: gate })),
    /PUBLISH_NOT_REACHABLE/,
  );
  await assert.rejects(
    client.tasks
      .get("deploy")
      .fn(
        { ...baseInput, deploy: true },
        ctx({ parent: { sha, reachable: false } }),
      ),
    /PUBLISH_NOT_REACHABLE/,
  );
});

test("deploy requires confirmation of the exact published SHA", async () => {
  const client = fakeClient();
  const sha = "b".repeat(40);

  let reply = { confirmed: true, deployedSha: "c".repeat(40) };

  buildCommitJournalWorkflow(client, {
    gate: async () => assert.fail(),
    publish: async () => assert.fail(),
    deploy: async () => reply,
  });

  const run = () =>
    client.tasks
      .get("deploy")
      .fn(
        { ...baseInput, deploy: true },
        ctx({ parent: { sha, reachable: true } }),
      );

  await assert.rejects(run(), /DEPLOY_SHA_MISMATCH/);
  reply = { confirmed: false };
  await assert.rejects(run(), /DEPLOY_UNCONFIRMED/);
});
