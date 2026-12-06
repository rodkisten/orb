import { z } from "zod";

const sha = z.string().regex(/^[a-f0-9]{40}$/);

export const ciTargetSchema = z
  .object({
    repository: z.string().regex(/^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/),
    sha,
    workflow: z
      .string()
      .max(230)
      .regex(/^[A-Za-z0-9_.-]+\.ya?ml$/),
    branch: z.string().min(1).max(255),
  })
  .strict();

export type CiTarget = z.infer<typeof ciTargetSchema>;

const runSchema = z.object({
  id: z.number().int().positive().safe(),
  workflow_id: z.number().int().positive().safe(),
  run_attempt: z.number().int().positive().safe(),
  head_sha: sha,
  head_branch: z.string().nullable(),
  event: z.string(),
  status: z.string(),
  conclusion: z.string().nullable(),
  created_at: z.string().datetime({ offset: true }),
  head_repository: z
    .object({
      full_name: z.string(),
    })
    .nullable(),
});

const responseSchema = z.object({
  total_count: z.number().int().nonnegative(),
  workflow_runs: z.array(runSchema).max(100),
});

export function classifyCiRuns(
  input: CiTarget,
  response: unknown,
  workflowId: number,
) {
  const target = ciTargetSchema.parse(input);
  const parsed = responseSchema.safeParse(response);

  if (!parsed.success || !Number.isSafeInteger(workflowId) || workflowId <= 0) {
    return { state: "unconfirmed" } as const;
  }

  const { total_count, workflow_runs } = parsed.data;

  if (total_count !== workflow_runs.length) {
    return {
      state: "unconfirmed",
      reason: "CI_INCOMPLETE_INVENTORY",
    } as const;
  }

  const runs = workflow_runs.filter(
    (run) =>
      run.head_sha === target.sha &&
      run.head_branch === target.branch &&
      run.workflow_id === workflowId &&
      run.event === "push" &&
      run.head_repository?.full_name.toLowerCase() ===
        target.repository.toLowerCase(),
  );

  if (!runs.length) {
    return {
      state: "pending",
      reason: "CI_RUN_NOT_FOUND",
    } as const;
  }

  runs.sort(
    (a, b) =>
      Date.parse(b.created_at) - Date.parse(a.created_at) ||
      b.id - a.id ||
      b.run_attempt - a.run_attempt,
  );

  const run = runs[0]!;

  const evidence = {
    sha: run.head_sha,
    runId: run.id,
    attempt: run.run_attempt,
    workflowId: run.workflow_id,
    url: `https://github.com/${target.repository}/actions/runs/${run.id}`,
    status: run.status,
    conclusion: run.conclusion,
  };

  if (run.status === "completed") {
    if (run.conclusion === "success") {
      return { state: "succeeded", evidence } as const;
    }

    if (
      [
        "failure",
        "cancelled",
        "timed_out",
        "action_required",
        "startup_failure",
        "stale",
      ].includes(run.conclusion ?? "")
    ) {
      return { state: "failed", evidence } as const;
    }

    return { state: "unconfirmed", evidence } as const;
  }

  if (run.conclusion !== null) {
    return { state: "unconfirmed", evidence } as const;
  }

  if (run.status === "in_progress") {
    return { state: "running", evidence } as const;
  }

  if (["queued", "requested", "waiting", "pending"].includes(run.status)) {
    return { state: "pending", evidence } as const;
  }

  return { state: "unconfirmed", evidence } as const;
}

type GitHubRead = (path: string) => Promise<unknown>;

export async function observeCi(input: CiTarget, read: GitHubRead) {
  const target = ciTargetSchema.parse(input);

  try {
    const workflow = await read(
      `/actions/workflows/${encodeURIComponent(target.workflow)}`,
    );

    const identity = z
      .object({
        id: z.number().int().positive().safe(),
        path: z.string(),
      })
      .parse(workflow);

    if (identity.path !== `.github/workflows/${target.workflow}`) {
      return { state: "unconfirmed" } as const;
    }

    const query = new URLSearchParams({
      head_sha: target.sha,
      branch: target.branch,
      event: "push",
      per_page: "100",
    });

    const response = await read(
      `/actions/workflows/${identity.id}/runs?${query}`,
    );

    return classifyCiRuns(target, response, identity.id);
  } catch {
    return {
      state: "unconfirmed",
      reason: "CI_OBSERVATION_UNAVAILABLE",
    } as const;
  }
}
