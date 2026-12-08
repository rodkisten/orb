import { z } from "zod";
import { ciTargetSchema } from "./delivery-ci";
import { worktreeCommitSchema } from "./worktree-publication";
import { deliveryDigest } from "./delivery-coordinator";

export const deploymentPolicySchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("ci-only"),
    })
    .strict(),
  z
    .object({
      mode: z.literal("deploy"),
      workflow: ciTargetSchema.shape.workflow,
      requiredJobs: z
        .array(z.string().min(1).max(200))
        .min(1)
        .max(20)
        .refine((jobs) => new Set(jobs).size === jobs.length),
      runtime: z.literal("orb-api"),
    })
    .strict(),
]);

export const deliveryPlanSchema = worktreeCommitSchema
  .extend({
    deployment: deploymentPolicySchema.default({ mode: "ci-only" }),
    ci: ciTargetSchema.pick({
      branch: true,
      workflow: true,
    }),
  })
  .strict();

export type DeliveryPlan = z.infer<typeof deliveryPlanSchema>;

export function publicationInput(plan: DeliveryPlan) {
  const { ci, deployment, ...publication } = plan;
  return worktreeCommitSchema.parse(publication);
}

export class DeliveryPlanStore {
  constructor(private readonly db: D1Database) {}

  async save(input: DeliveryPlan) {
    const plan = deliveryPlanSchema.parse(input);
    const repository = plan.repository.toLowerCase();
    const digest = await deliveryDigest(publicationInput(plan));
    const now = Date.now();

    const canonical = JSON.stringify(
      deliveryPlanSchema.parse({
        ...plan,
        repository,
        allowDefaultBranch: Boolean(plan.allowDefaultBranch),
      }),
    );

    await this.db
      .prepare(
        `INSERT INTO delivery_operations (
         id,repository,digest,state,revision,
         created_at,updated_at,plan_json
       )
       VALUES(?,?,?,'queued',0,?,?,?)
       ON CONFLICT(repository,id) DO NOTHING`,
      )
      .bind(plan.operationId, repository, digest, now, now, canonical)
      .run();

    const existing = await this.get(repository, plan.operationId);

    if (!existing || JSON.stringify(existing) !== canonical) {
      throw new Error("DELIVERY_PLAN_CONFLICT");
    }

    return existing;
  }

  async get(repository: string, operationId: string) {
    const row = await this.db
      .prepare(
        `SELECT plan_json FROM delivery_operations
       WHERE repository=? AND id=?`,
      )
      .bind(repository.toLowerCase(), operationId)
      .first<{ plan_json: string | null }>();

    if (!row?.plan_json) return null;

    return deliveryPlanSchema.parse(JSON.parse(row.plan_json));
  }
}
