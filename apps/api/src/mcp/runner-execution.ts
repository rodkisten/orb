import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { readServicePayload } from "../../../../core/protocol/client.mjs";
import {
  requestService,
  type ServiceCredentials,
} from "../../../../core/transport/service-http";
import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

const root = "/v1/execution";

const identity = z.string().regex(/^[a-zA-Z0-9_.:-]{1,128}$/);
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const args = z
  .array(
    z
      .string()
      .max(4096)
      .refine((value) => !value.includes("\0")),
  )
  .max(64)
  .optional();

const job = z
  .object({
    name: identity,
    task: identity,
    args,
  })
  .strict();

const pipelineJob = job
  .extend({
    dependsOn: z.array(identity).max(32).optional(),
  })
  .strict();

const operation = z
  .object({
    repository,
    operationId: identity,
  })
  .strict();

const session = z
  .object({
    repository,
    sessionId: identity,
  })
  .strict();

export const runnerExecutionSchemas = {
  capabilities: z.object({ repository }).strict(),
  batch: operation
    .extend({
      sha,
      jobs: z.array(job).min(1).max(32),
    })
    .strict(),
  pipeline: operation
    .extend({
      sha,
      jobs: z.array(pipelineJob).min(1).max(32),
      failFast: z.boolean().optional(),
    })
    .strict(),
  pipelineStatus: operation,
  sessionOpen: session.extend({ sha }).strict(),
  sessionExec: session
    .extend({
      executionId: identity,
      task: identity,
      args,
    })
    .strict(),
  sessionStatus: session,
  sessionClose: session,
};

type RunnerConfig = McpEnv & {
  ORB_RUNNER_URL?: string;
  ORB_RUNNER_TOKEN?: string;
  ORB_RUNNER_ACCESS_ID?: string;
  ORB_RUNNER_ACCESS_SECRET?: string;
};

export function credentials(env: RunnerConfig): ServiceCredentials {
  return {
    url: env.ORB_RUNNER_URL,
    token: env.ORB_RUNNER_TOKEN,
    accessId: env.ORB_RUNNER_ACCESS_ID,
    accessSecret: env.ORB_RUNNER_ACCESS_SECRET,
  };
}

export function runnerExecutionQuery(
  path: string,
  input: Record<string, string>,
) {
  return root + path + "?" + new URLSearchParams(input).toString();
}

export async function callRunnerExecution(
  config: ServiceCredentials,
  path: string,
  body?: unknown,
  timeoutMs = 8000,
) {
  if (!config.url || !config.token) {
    throw new Error("RUNNER_UNCONFIGURED");
  }

  const response = await requestService(config, path, body, timeoutMs, {
    protocol: 1,
  });

  if (!response) {
    throw new Error("RUNNER_UNCONFIGURED");
  }

  if (!response.ok) {
    throw new Error("RUNNER_HTTP_" + response.status);
  }

  const decoded = await readServicePayload(response);
  const data: unknown = decoded.data;

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("RUNNER_INVALID_RESPONSE");
  }

  return data as Record<string, unknown>;
}

export function runnerExecutionError(error: unknown) {
  const code =
    error instanceof Error && /^RUNNER_[A-Z0-9_]+$/.test(error.message)
      ? error.message
      : "RUNNER_TRANSPORT_FAILURE";

  return {
    error: code,
    outcomeConfirmed: false,
    retryable: false,
  };
}

type Route = {
  name: string;
  description: string;
  schema: z.ZodObject<z.ZodRawShape>;
  write: boolean;
  path: string;
  query?: boolean;
  omitRepository?: boolean;
};

const schemas = runnerExecutionSchemas;

const routes: Route[] = [
  {
    name: "runner_capabilities",
    description: "Discover supported isolated runner execution capabilities.",
    schema: schemas.capabilities,
    write: false,
    path: "/capabilities",
    omitRepository: true,
  },
  {
    name: "runner_exec_batch",
    description: "Atomically submit authorized tasks at an immutable commit.",
    schema: schemas.batch,
    write: true,
    path: "/batch",
  },
  {
    name: "runner_parallel",
    description: "Submit independent tasks for parallel isolated execution.",
    schema: schemas.batch,
    write: true,
    path: "/batch",
  },
  {
    name: "runner_pipeline",
    description: "Submit a persistent dependency-aware execution DAG.",
    schema: schemas.pipeline,
    write: true,
    path: "/pipeline",
  },
  {
    name: "runner_pipeline_status",
    description: "Read the persisted pipeline and its job states.",
    schema: schemas.pipelineStatus,
    write: false,
    path: "/pipeline",
    query: true,
  },
  {
    name: "runner_session_open",
    description: "Open an immutable-commit execution session.",
    schema: schemas.sessionOpen,
    write: true,
    path: "/session/open",
  },
  {
    name: "runner_session_exec",
    description: "Submit an authorized task to a persistent execution session.",
    schema: schemas.sessionExec,
    write: true,
    path: "/session/exec",
  },
  {
    name: "runner_session_status",
    description: "Read session state and execution history.",
    schema: schemas.sessionStatus,
    write: false,
    path: "/session",
    query: true,
  },
  {
    name: "runner_session_close",
    description: "Close a session after its active jobs drain.",
    schema: schemas.sessionClose,
    write: true,
    path: "/session/close",
  },
];

function validateResponseIdentity(
  input: Record<string, unknown>,
  result: Record<string, unknown>,
  route: Route,
) {
  if (route.omitRepository) return;

  for (const key of ["repository", "operationId", "sessionId", "sha"]) {
    if (input[key] === undefined) continue;

    if (result[key] !== input[key]) {
      throw new Error("RUNNER_IDENTITY_MISMATCH");
    }
  }
}

async function executeRoute(route: Route, env: McpEnv, raw: unknown) {
  const parsed = route.schema.safeParse(raw);

  if (!parsed.success) {
    return reply({ error: "RUNNER_INVALID_INPUT" });
  }

  const input = parsed.data as Record<string, unknown>;

  if (
    typeof input.repository !== "string" ||
    !repositoryAllowed(env, input.repository)
  ) {
    return reply({ error: "RUNNER_REPOSITORY_DENIED" });
  }

  try {
    const path = route.query
      ? runnerExecutionQuery(route.path, input as Record<string, string>)
      : root + route.path;

    const result = await callRunnerExecution(
      credentials(env),
      path,
      route.write ? input : undefined,
    );

    validateResponseIdentity(input, result, route);

    return reply(result);
  } catch (error) {
    return reply(runnerExecutionError(error));
  }
}

export function registerRunnerExecution(server: McpServer, env: McpEnv) {
  for (const route of routes) {
    server.registerTool(
      route.name,
      {
        description: route.description,
        inputSchema: route.schema.shape,
        annotations: route.write ? writeAnnotations : annotations,
      },
      async (input: unknown) => executeRoute(route, env, input),
    );
  }
}
