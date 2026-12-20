import { createHash } from "node:crypto";
import {
  commitJournalInputSchema,
  commitJournalResultSchema,
  type CommitJournalInput,
  type CommitJournalResult,
} from "./contracts.ts";
import type { FlowApiBridge } from "./api-bridge.ts";
import {
  GateOutputSchema,
  PublishOutputSchema,
  DeployOutputSchema,
  assertPublishedMatchesGate,
} from "./step-validators.ts";

// Minimal structural view of the Hatchet SDK surface used here. Kept narrow on
// purpose so the workflow can be unit-tested without a live engine and so an
// SDK upgrade that breaks a signature fails at compile time.
export interface FlowTaskContext {
  abortController: AbortController;
  logger: { info(message: string, detail?: unknown): void };
  parentOutput(handle: FlowTaskHandle | string): Promise<unknown>;
}

export interface FlowTaskOpts {
  name: string;
  parents?: FlowTaskHandle[];
  retries?: number;
  backoff?: { factor?: number; maxSeconds?: number };
  executionTimeout?: string;
  scheduleTimeout?: string;
  fn?: (input: unknown, ctx: FlowTaskContext) => Promise<unknown> | unknown;
}

export interface FlowTaskHandle {
  name: string;
}

export interface FlowWorkflowBuilder {
  task(opts: FlowTaskOpts): FlowTaskHandle;
}

export interface FlowClient {
  workflow(opts: {
    name: string;
    description?: string;
    inputValidator?: unknown;
  }): FlowWorkflowBuilder;
}

export interface BuiltCommitJournalWorkflow {
  declaration: unknown;
  gate: FlowTaskHandle;
  publish: FlowTaskHandle;
  deploy: FlowTaskHandle;
}

// A stable identity is required before a retryable step can change state.
// Derive it from the normalized commit intent, not a run ID or scheduling
// metadata. Explicit keys remain authoritative and are checked by the journal.
export function resolveCommitJournalInput(
  raw: unknown,
): CommitJournalInput & { operationId: string } {
  const input = commitJournalInputSchema.parse(raw);

  if (input.operationId) return { ...input, operationId: input.operationId };

  const intent = {
    repository: input.repository,
    branch: input.branch,
    expectedHeadSha: input.expectedHeadSha,
    message: input.message,
    allowSafeRebase: input.allowSafeRebase,
    dryRun: input.dryRun,
    deploy: input.deploy,
    files: input.files,
  };
  const digest = createHash("sha256")
    .update(JSON.stringify(intent))
    .digest("hex");

  return { ...input, operationId: "flow-" + digest };
}

function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}

function requireReachable(published: { reachable: boolean }): void {
  if (!published.reachable) fail("PUBLISH_NOT_REACHABLE");
}

function requireConfirmedDeployment(
  published: { sha: string },
  deployed: { confirmed: boolean; deployedSha?: string },
): void {
  if (!deployed.confirmed) fail("DEPLOY_UNCONFIRMED");

  if (deployed.deployedSha !== published.sha) fail("DEPLOY_SHA_MISMATCH");
}

// The durable commit-journal workflow.
//
// Steps reuse the existing, idempotent `github_commit_batch` pipeline via the
// API bridge rather than reimplementing quality gates, CAS or reachability. The
// workflow adds durability: retries with backoff, per-step deadlines,
// checkpoints between steps and cancellation. Publication is CAS-guarded and
// only ever runs on a gate-validated candidate SHA.
export function buildCommitJournalWorkflow(
  client: FlowClient,
  bridge: FlowApiBridge,
): BuiltCommitJournalWorkflow {
  const workflow = client.workflow({
    name: "orb-commit-journal",
    description:
      "Durable autonomous commit: gate candidate, CAS-publish, confirm reachability, deploy.",
    inputValidator: commitJournalInputSchema,
  });
  const signalOf = (ctx: FlowTaskContext) => ctx.abortController.signal;
  const gate = workflow.task({
    name: "gate",
    retries: 3,
    backoff: { factor: 2, maxSeconds: 30 },
    executionTimeout: "20m",
    scheduleTimeout: "15m",
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = resolveCommitJournalInput(raw);
      const out = await bridge.gate(input, signalOf(ctx));
      // Never publish a candidate the gate did not validate.
      const parsed = GateOutputSchema.parse(out);

      if (!parsed.passed)
        throw Object.assign(
          new Error(parsed.failureCode ?? "QUALITY_GATE_FAILED"),
          {
            code: parsed.failureCode ?? "QUALITY_GATE_FAILED",
          },
        );

      return parsed;
    },
  });
  const publish = workflow.task({
    name: "publish",
    parents: [gate],
    retries: 2,
    backoff: { factor: 2, maxSeconds: 20 },
    executionTimeout: "10m",
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = resolveCommitJournalInput(raw);
      const gated = GateOutputSchema.parse(await ctx.parentOutput(gate));

      if (!gated.passed) fail(gated.failureCode ?? "QUALITY_GATE_FAILED");

      if (input.dryRun) return { sha: gated.commitSha, reachable: false };

      const out = await bridge.publish(input, gated, signalOf(ctx));
      const parsed = PublishOutputSchema.parse(out);

      assertPublishedMatchesGate(gated.commitSha, parsed.sha);
      requireReachable(parsed);

      return parsed;
    },
  });
  const deploy = workflow.task({
    name: "deploy",
    parents: [publish],
    retries: 2,
    backoff: { factor: 2, maxSeconds: 30 },
    executionTimeout: "15m",
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = resolveCommitJournalInput(raw);
      const published = PublishOutputSchema.parse(
        await ctx.parentOutput(publish),
      );

      if (!input.deploy || input.dryRun)
        return { confirmed: false, rollback: false };

      requireReachable(published);

      const parsed = DeployOutputSchema.parse(
        await bridge.deploy(input, published, signalOf(ctx)),
      );

      requireConfirmedDeployment(published, parsed);

      return parsed;
    },
  });

  return { declaration: workflow, gate, publish, deploy };
}

// Assemble the final structured result from the step outputs. Kept pure so it
// can be asserted in tests and reused by the MCP status tool.
export function assembleResult(
  input: CommitJournalInput,
  gate: { commitSha: string },
  published: { sha: string; reachable: boolean; url?: string },
  deployed?: { confirmed: boolean; deployedSha?: string },
): CommitJournalResult {
  const resolved = resolveCommitJournalInput(input);

  assertPublishedMatchesGate(gate.commitSha, published.sha);

  if (!resolved.dryRun) requireReachable(published);

  const confirmed =
    !resolved.dryRun && resolved.deploy && Boolean(deployed?.confirmed);

  if (confirmed && deployed) requireConfirmedDeployment(published, deployed);

  return commitJournalResultSchema.parse({
    operationId: resolved.operationId,
    repository: input.repository,
    branch: input.branch,
    commitSha: gate.commitSha,
    published: !resolved.dryRun && published.reachable,
    reachable: !resolved.dryRun && published.reachable,
    deployed: confirmed,
    ...(confirmed && deployed?.deployedSha
      ? { deployedSha: deployed.deployedSha }
      : {}),
    ...(!resolved.dryRun && published.url ? { url: published.url } : {}),
  });
}
