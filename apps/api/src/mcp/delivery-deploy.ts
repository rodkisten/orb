import { z } from "zod";

const positiveId = z.number().int().positive().safe();
const sha = z.string().regex(/^[a-f0-9]{40}$/);

export const deployTargetSchema = z
  .object({
    repository: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/),
    sha,
    workflow: z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_.-]+\.ya?ml$/),
    runId: positiveId,
    attempt: positiveId,
    requiredJobs: z.array(z.string().min(1).max(200)).min(1).max(20),
  })
  .strict()
  .refine(
    (target) =>
      new Set(target.requiredJobs).size === target.requiredJobs.length,
    {
      message: "Duplicate required jobs",
    },
  );

export type DeployTarget = z.infer<typeof deployTargetSchema>;

const jobSchema = z.object({
  id: positiveId,
  run_id: positiveId,
  run_attempt: positiveId,
  name: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
});

const inventorySchema = z.object({
  total_count: z.number().int().nonnegative(),
  jobs: z.array(jobSchema).max(100),
});

export function classifyDeployJobs(input: DeployTarget, payload: unknown) {
  const target = deployTargetSchema.parse(input);
  const parsed = inventorySchema.safeParse(payload);

  if (!parsed.success) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_INVALID_INVENTORY",
    } as const;
  }

  const { jobs, total_count } = parsed.data;

  if (
    total_count !== jobs.length ||
    new Set(jobs.map((job) => job.id)).size !== jobs.length ||
    jobs.some(
      (job) =>
        job.run_id !== target.runId || job.run_attempt !== target.attempt,
    )
  ) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_INVENTORY_MISMATCH",
    } as const;
  }

  const required = target.requiredJobs.map((name) =>
    jobs.filter((job) => job.name === name),
  );

  if (required.some((matches) => matches.length > 1)) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_AMBIGUOUS_JOB",
    } as const;
  }

  if (required.some((matches) => matches.length === 0)) {
    return {
      state: "pending",
      reason: "DEPLOY_REQUIRED_JOB_NOT_FOUND",
    } as const;
  }

  const selected = required.map((matches) => matches[0]!);

  const evidence = {
    sha: target.sha,
    runId: target.runId,
    attempt: target.attempt,
    url:
      `https://github.com/${target.repository}` +
      `/actions/runs/${target.runId}`,
    jobs: selected.map((job) => ({
      id: job.id,
      name: job.name,
      status: job.status,
      conclusion: job.conclusion,
    })),
  };

  if (
    selected.some(
      (job) => job.status !== "completed" && job.conclusion !== null,
    )
  ) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_CONTRADICTORY_JOB",
      evidence,
    } as const;
  }

  if (
    selected.some(
      (job) =>
        job.status === "completed" &&
        [
          "failure",
          "cancelled",
          "timed_out",
          "action_required",
          "startup_failure",
          "stale",
        ].includes(job.conclusion ?? ""),
    )
  ) {
    return { state: "failed", evidence } as const;
  }

  if (
    selected.some(
      (job) => job.status === "completed" && job.conclusion !== "success",
    )
  ) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_JOB_NOT_EXECUTED",
      evidence,
    } as const;
  }

  if (
    selected.every(
      (job) => job.status === "completed" && job.conclusion === "success",
    )
  ) {
    return {
      state: "succeeded",
      evidence,
    } as const;
  }

  if (
    selected.some(
      (job) =>
        ![
          "completed",
          "queued",
          "pending",
          "waiting",
          "requested",
          "in_progress",
        ].includes(job.status),
    )
  ) {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_UNKNOWN_JOB_STATE",
      evidence,
    } as const;
  }

  return {
    state: selected.some((job) => job.status === "in_progress")
      ? "running"
      : "pending",
    evidence,
  } as const;
}

export async function observeDeployJobs(
  input: DeployTarget,
  read: (path: string) => Promise<unknown>,
) {
  const target = deployTargetSchema.parse(input);

  try {
    const payload = await read(
      `/actions/runs/${target.runId}` +
        `/attempts/${target.attempt}/jobs?per_page=100`,
    );

    return classifyDeployJobs(target, payload);
  } catch {
    return {
      state: "unconfirmed",
      reason: "DEPLOY_OBSERVATION_UNAVAILABLE",
    } as const;
  }
}
