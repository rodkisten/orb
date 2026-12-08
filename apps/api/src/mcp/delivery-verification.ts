import { z } from "zod";
import {
  provenanceTargetSchema,
  verifyProvenance,
  type ProvenanceTarget,
} from "./delivery-provenance";
import { observeDeployJobs } from "./delivery-deploy";

export const verificationTargetSchema = provenanceTargetSchema
  .extend({
    requiredJobs: z.array(z.string().min(1).max(200)).min(1).max(20),
  })
  .strict()
  .refine(
    (target) =>
      new Set(target.requiredJobs).size === target.requiredJobs.length,
  );

export type VerificationTarget = z.infer<typeof verificationTargetSchema>;

type ArtifactReader = (
  target: ProvenanceTarget,
) => Promise<
  { confirmed: true; evidence: unknown } | { confirmed: false; reason: string }
>;

type VerificationDependencies = {
  artifact: ArtifactReader;
  github: (path: string) => Promise<unknown>;
  runtime: () => Promise<unknown>;
};

const runtimeSchema = z.object({
  status: z.literal("ok"),
  service: z.literal("orb-api"),
  releaseConfirmed: z.literal(true),
  releaseSha: z.string().regex(/^[a-f0-9]{40}$/),
});

export function verifyRuntime(sha: string, payload: unknown) {
  const parsed = runtimeSchema.safeParse(payload);

  return parsed.success && parsed.data.releaseSha === sha;
}

export async function verifyDeployment(
  input: VerificationTarget,
  deps: VerificationDependencies,
) {
  const target = verificationTargetSchema.parse(input);

  const { requiredJobs, ...identity } = target;

  try {
    const artifact = await deps.artifact(identity);

    if (!artifact.confirmed) {
      return {
        state: "unconfirmed",
        stage: "provenance",
        reason: "DEPLOY_PROVENANCE_UNCONFIRMED",
      } as const;
    }

    const proof = verifyProvenance(identity, artifact.evidence);

    if (!proof.confirmed) {
      return {
        state: "unconfirmed",
        stage: "provenance",
        reason: proof.reason,
      } as const;
    }

    const jobs = await observeDeployJobs(
      {
        repository: target.repository,
        sha: target.sha,
        workflow: target.deploy.workflow,
        runId: target.deploy.runId,
        attempt: target.deploy.attempt,
        requiredJobs,
      },
      deps.github,
    );

    if (jobs.state !== "succeeded") {
      return {
        state: jobs.state,
        stage: "jobs",
        provenance: proof.evidence,
        jobs,
      } as const;
    }

    let runtime: unknown;

    try {
      runtime = await deps.runtime();
    } catch {
      return {
        state: "unconfirmed",
        stage: "runtime",
        reason: "DEPLOY_RUNTIME_UNAVAILABLE",
        provenance: proof.evidence,
        jobs,
      } as const;
    }

    if (!verifyRuntime(target.sha, runtime)) {
      return {
        state: "unconfirmed",
        stage: "runtime",
        reason: "DEPLOY_RUNTIME_MISMATCH",
        provenance: proof.evidence,
        jobs,
      } as const;
    }

    return {
      state: "succeeded",
      stage: "verified",
      provenance: proof.evidence,
      jobs,
      runtime: {
        releaseSha: target.sha,
        releaseConfirmed: true,
      },
    } as const;
  } catch {
    return {
      state: "unconfirmed",
      stage: "verification",
      reason: "DEPLOY_VERIFICATION_UNAVAILABLE",
    } as const;
  }
}
