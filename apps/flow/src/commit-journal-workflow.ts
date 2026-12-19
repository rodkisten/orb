import {
  commitJournalInputSchema,
  commitJournalResultSchema,
  type CommitJournalInput,
  type CommitJournalResult,
} from './contracts.ts';
import type { FlowApiBridge } from './api-bridge.ts';
import {
  GateOutputSchema,
  PublishOutputSchema,
  DeployOutputSchema,
  assertPublishedMatchesGate,
} from './step-validators.ts';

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
    name: 'orb-commit-journal',
    description:
      'Durable autonomous commit: gate candidate, CAS-publish, confirm reachability, deploy.',
    inputValidator: commitJournalInputSchema,
  });

  const signalOf = (ctx: FlowTaskContext) => ctx.abortController.signal;

  const gate = workflow.task({
    name: 'gate',
    retries: 3,
    backoff: { factor: 2, maxSeconds: 30 },
    executionTimeout: '20m',
    scheduleTimeout: '15m',
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = commitJournalInputSchema.parse(raw);
      const out = await bridge.gate(input, signalOf(ctx));
      // Never publish a candidate the gate did not validate.
      const parsed = GateOutputSchema.parse(out);
      if (!parsed.passed)
        throw Object.assign(new Error(parsed.failureCode ?? 'QUALITY_GATE_FAILED'), {
          code: parsed.failureCode ?? 'QUALITY_GATE_FAILED',
        });
      return parsed;
    },
  });

  const publish = workflow.task({
    name: 'publish',
    parents: [gate],
    retries: 2,
    backoff: { factor: 2, maxSeconds: 20 },
    executionTimeout: '10m',
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = commitJournalInputSchema.parse(raw);
      const gated = GateOutputSchema.parse(await ctx.parentOutput(gate));
      const out = await bridge.publish(input, gated, signalOf(ctx));
      const parsed = PublishOutputSchema.parse(out);
      assertPublishedMatchesGate(gated.commitSha, parsed.sha);
      return parsed;
    },
  });

  const deploy = workflow.task({
    name: 'deploy',
    parents: [publish],
    retries: 2,
    backoff: { factor: 2, maxSeconds: 30 },
    executionTimeout: '15m',
    fn: async (raw: unknown, ctx: FlowTaskContext) => {
      const input = commitJournalInputSchema.parse(raw);
      const published = PublishOutputSchema.parse(await ctx.parentOutput(publish));
      if (!input.deploy) return { confirmed: false, rollback: false };
      const out = await bridge.deploy(input, published, signalOf(ctx));
      return DeployOutputSchema.parse(out);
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
  return commitJournalResultSchema.parse({
    operationId: input.operationId ?? 'auto',
    repository: input.repository,
    branch: input.branch,
    commitSha: gate.commitSha,
    published: true,
    reachable: published.reachable,
    deployed: deployed?.confirmed ?? false,
    ...(deployed?.deployedSha ? { deployedSha: deployed.deployedSha } : {}),
    ...(published.url ? { url: published.url } : {}),
  });
}
