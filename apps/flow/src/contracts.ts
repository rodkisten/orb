import { z } from "zod";

// Wire contracts for the durable commit-journal workflow.
//
// These describe the *orchestration* inputs (what the client submits) and the
// per-step outputs that flow between Hatchet steps. The actual commit, quality
// gates, CAS publication and deploy are owned by the API
// (github_commit_batch / delivery) — these contracts orchestrate the retries,
// checkpoints, deadlines and cancellation around them. Never store secrets here.

export const commitJournalInputSchema = z
  .object({
    repository: z
      .string()
      .regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/)
      .describe("owner/repo"),
    branch: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_./-]+$/),
    expectedHeadSha: z.string().regex(/^[a-f0-9]{40}$/),
    message: z.string().min(1).max(4000),
    operationId: z
      .string()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
    allowSafeRebase: z.boolean().optional().default(false),
    dryRun: z.boolean().optional().default(false),
    deploy: z.boolean().optional().default(false),
    files: z
      .array(
        z
          .object({
            path: z.string().min(1).max(512),
            content: z.string().max(262144).optional(),
            patch: z.string().min(1).max(262144).optional(),
            delete: z.boolean().optional(),
            renameTo: z.string().min(1).max(512).optional(),
            replacements: z
              .array(
                z.object({
                  search: z.string().min(1).max(65536),
                  replacement: z.string().max(65536),
                }),
              )
              .min(1)
              .max(50)
              .optional(),
          })
          .strict(),
      )
      .min(1)
      .max(50),
    deadlineSeconds: z
      .number()
      .int()
      .min(30)
      .max(3600)
      .optional()
      .default(1800),
    correlationId: z.string().min(1).max(200).optional(),
  })
  .strict();

export type CommitJournalInput = z.infer<typeof commitJournalInputSchema>;

// Output of the "gate" step: the immutable candidate commit SHA and whether the
// quality gates passed. Bound to the exact SHA (no cached boolean).
export const gateOutputSchema = z
  .object({
    commitSha: z.string().regex(/^[a-f0-9]{40}$/),
    passed: z.boolean(),
    rebased: z.boolean().default(false),
    effectiveHeadSha: z.string().regex(/^[a-f0-9]{40}$/),
    formatSkipped: z.boolean().default(false),
    failureCode: z.string().max(100).optional(),
  })
  .strict();

export type GateOutput = z.infer<typeof gateOutputSchema>;

export const publishOutputSchema = z
  .object({
    sha: z.string().regex(/^[a-f0-9]{40}$/),
    url: z.string().url().optional(),
    reachable: z.boolean(),
  })
  .strict();

export type PublishOutput = z.infer<typeof publishOutputSchema>;

export const deployOutputSchema = z
  .object({
    deployedSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    confirmed: z.boolean(),
    rollback: z.boolean().default(false),
    detail: z.string().max(500).optional(),
  })
  .strict();

export type DeployOutput = z.infer<typeof deployOutputSchema>;

export const commitJournalResultSchema = z
  .object({
    operationId: z.string(),
    repository: z.string(),
    branch: z.string(),
    commitSha: z.string().regex(/^[a-f0-9]{40}$/),
    published: z.boolean(),
    reachable: z.boolean(),
    deployed: z.boolean().default(false),
    deployedSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    url: z.string().optional(),
  })
  .strict();

export type CommitJournalResult = z.infer<typeof commitJournalResultSchema>;
