import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";
import {
  callRunnerExecution,
  credentials,
  runnerExecutionError,
  runnerExecutionSchemas,
} from "./runner-execution";
import { normalizeJobState, waitForJob } from "./job-engine-state";
import {
  retryableRunnerJob,
  readOriginalRunnerArgs,
} from "./runner-retry-policy";
import { adaptJobSnapshot } from "../../../../core/protocol/client.mjs";

const operationId = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);

const execSchema = z
  .object({
    repository,
    sha: z.string().regex(/^[a-f0-9]{40}$/),
    operationId,
    task: z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/),
    args: z
      .array(
        z
          .string()
          .max(4096)
          .refine((arg) => !arg.includes("\0")),
      )
      .max(64)
      .optional(),
  })
  .strict();

const waitSchema = z
  .object({
    repository,
    jobId: z.string().uuid(),
    timeoutMs: z.number().int().min(100).max(20000).default(10000),
  })
  .strict();

const retrySchema = z
  .object({
    repository,
    jobId: z.string().uuid(),
    operationId,
  })
  .strict();

export const runnerJobSchemas = {
  exec: execSchema,
  wait: waitSchema,
  retry: retrySchema,
};

type ExecInput = z.infer<typeof execSchema>;

async function readJob(
  env: McpEnv,
  repo: string,
  jobId: string,
  timeoutMs = 8000,
) {
  const job = await callRunnerExecution(
    credentials(env),
    "/jobs/" + jobId,
    undefined,
    Math.max(1, Math.min(8000, timeoutMs)),
  );

  if (job.id !== jobId || job.repository !== repo) {
    throw new Error("RUNNER_IDENTITY_MISMATCH");
  }

  return job;
}

async function submitSingle(env: McpEnv, input: ExecInput) {
  const batch = runnerExecutionSchemas.batch.parse({
    repository: input.repository,
    sha: input.sha,
    operationId: input.operationId,
    jobs: [
      {
        name: "execution",
        task: input.task,
        args: input.args,
      },
    ],
  });

  const result = await callRunnerExecution(
    credentials(env),
    "/v1/execution/batch",
    batch,
  );

  if (
    result.repository !== input.repository ||
    result.operationId !== input.operationId ||
    result.sha !== input.sha ||
    !Array.isArray(result.jobs) ||
    result.jobs.length !== 1
  ) {
    throw new Error("RUNNER_IDENTITY_MISMATCH");
  }

  const job = result.jobs[0];

  if (
    !job ||
    job.name !== "execution" ||
    job.task !== input.task ||
    !z.string().uuid().safeParse(job.id).success
  ) {
    throw new Error("RUNNER_INVALID_RESPONSE");
  }

  return {
    repository: input.repository,
    operationId: input.operationId,
    sha: input.sha,
    task: input.task,
    jobId: job.id as string,
    accepted: true,
  };
}

function normalizeRunnerSnapshot(jobId: string, job: Record<string, unknown>) {
  const result =
    job.result && typeof job.result === "object" && !Array.isArray(job.result)
      ? (job.result as Record<string, unknown>)
      : {};

  return {
    id: jobId,
    source: "runner",
    state: normalizeJobState(job.state),
    sha: job.sha,
    exitCode: typeof result.exitCode === "number" ? result.exitCode : null,
    cleanupConfirmed: result.cleanupConfirmed === true,
  };
}

async function waitExecution(env: McpEnv, input: z.infer<typeof waitSchema>) {
  const result = await waitForJob(async (remaining) => {
    const job = await readJob(env, input.repository, input.jobId, remaining);

    return {
      ...job,
      state: normalizeJobState(job.state),
    };
  }, input.timeoutMs);

  return {
    ...result,
    protocol: adaptJobSnapshot(
      normalizeRunnerSnapshot(input.jobId, result.status),
      crypto.randomUUID(),
    ),
  };
}

async function retryIdentity(jobId: string, operationId: string) {
  const bytes = new TextEncoder().encode(
    JSON.stringify(["orb-runner-retry-v1", jobId, operationId]),
  );

  const digest = await crypto.subtle.digest("SHA-256", bytes);

  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

  return "retry:" + hex;
}

async function retryExecution(env: McpEnv, input: z.infer<typeof retrySchema>) {
  const original = await readJob(env, input.repository, input.jobId);

  if (!retryableRunnerJob(original)) {
    throw new Error("RUNNER_RETRY_NOT_CONFIRMED");
  }

  const execution = execSchema.parse({
    repository: input.repository,
    sha: original.sha,
    operationId: await retryIdentity(input.jobId, input.operationId),
    task: original.task,
    args: readOriginalRunnerArgs(original),
  });

  return {
    originalJobId: input.jobId,
    ...(await submitSingle(env, execution)),
  };
}

function registerJobTool<T extends { repository: string }>(
  server: McpServer,
  env: McpEnv,
  name: string,
  description: string,
  schema: z.ZodType<T, z.ZodTypeDef, unknown> & { shape: z.ZodRawShape },
  write: boolean,
  execute: (env: McpEnv, input: T) => Promise<unknown>,
) {
  server.registerTool(
    name,
    {
      description,
      inputSchema: schema.shape,
      annotations: write ? writeAnnotations : annotations,
    },
    async (raw: unknown) => {
      const parsed = schema.safeParse(raw);

      if (!parsed.success) {
        return reply({ error: "RUNNER_INVALID_INPUT" }, true);
      }

      if (!repositoryAllowed(env, parsed.data.repository)) {
        return reply({ error: "RUNNER_REPOSITORY_DENIED" }, true);
      }

      try {
        return reply(await execute(env, parsed.data));
      } catch (error) {
        return reply(runnerExecutionError(error), true);
      }
    },
  );
}

export function registerRunnerExecutionJobs(server: McpServer, env: McpEnv) {
  registerJobTool(
    server,
    env,
    "runner_exec",
    "Submit one isolated task with a persistent idempotent operation identity.",
    execSchema,
    true,
    submitSingle,
  );

  registerJobTool(
    server,
    env,
    "runner_exec_wait",
    "Wait for an authorized runner job within a bounded deadline.",
    waitSchema,
    false,
    waitExecution,
  );

  registerJobTool(
    server,
    env,
    "runner_retry_failed",
    "Retry a confirmed failed job with verified cleanup and original arguments.",
    retrySchema,
    true,
    retryExecution,
  );
}
