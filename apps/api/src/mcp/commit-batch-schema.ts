import { z } from "zod";
import { repository } from "./shared";

export const commitBatchSchema = z
  .object({
    repository,
    branch: z
      .string()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_./-]+$/),
    expectedHeadSha: z.string().regex(/^[a-f0-9]{40}$/),
    allowDefaultBranch: z
      .boolean()
      .optional()
      .describe(
        "Explicit opt-in for writing directly to the repository default branch",
      ),
    message: z.string().min(1).max(4000),
    dryRun: z.boolean().optional(),
    resumePrepared: z.boolean().optional(),
    allowSafeRebase: z.boolean().optional(),
    operationId: z
      .string()
      .min(8)
      .max(100)
      .regex(/^[A-Za-z0-9_.-]+$/)
      .optional(),
    recoverCommitSha: z
      .string()
      .regex(/^[a-f0-9]{40}$/)
      .optional(),
    files: z
      .array(
        z.object({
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
        }),
      )
      .min(1)
      .max(50),
  })
  .strict();

export type CommitBatchInput = z.infer<typeof commitBatchSchema>;
