import { handleSessionRequest } from "./session-http.mjs";
import { submitExecutionBatch } from "./execution-batch.mjs";
import { createProtocolReply, negotiateProtocol } from "./protocol/http.mjs";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { streamJobLogs } from "./sse.mjs";
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";

const digest = (value) => createHash("sha256").update(value).digest();

export function createRunnerServer({
  queue,
  worker,
  logs,
  token,
  info,
  fileIndex,
  artifactRoot,
  storageStatus,
}) {
  if (typeof token !== "string" || token.length < 32)
    throw new Error("Runner token must contain at least 32 characters");
  const expected = digest("Bearer " + token);
  return createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    async (req, res) => {
      const reply = createProtocolReply(req, res);
      if (negotiateProtocol(req.headers) === "unsupported") {
        req.resume();
        return reply(406, null);
      }
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
        req.resume();
        return reply(401, { error: "Unauthorized" });
      }
      try {
        const url = new URL(req.url, "http://localhost");

        return await dispatchRunnerRequest({
          req,
          res,
          url,
          queue,
          worker,
          logs,
          info,
          fileIndex,
          artifactRoot,
          storageStatus,
          reply,
        });
      } catch (error) {
        return handleRunnerError(error, reply);
      }
    },
  );
}

async function route_capabilities(context) {
  const { req, url, queue, reply } = context;
  if (req.method === "GET" && url.pathname === "/v1/execution/capabilities") {
    req.resume();

    return reply(200, {
      version: 1,
      execution: {
        single: true,
        atomicBatch: typeof queue.enqueueBatch === "function",
        maxBatchJobs: 32,
        persistentSessions: typeof queue.openSession === "function",
        maxSessionExecutions: 256,
        sessionIsolation: "immutable-commit",
        sessionCloseMode: "drain",

        pipeline: typeof queue.enqueuePipeline === "function",
        maxPipelineJobs: 32,
        dependencyScheduling: typeof queue.enqueuePipeline === "function",
        failFastQueuedJobs: typeof queue.enqueuePipeline === "function",

        immutableSha: true,
        idempotency: true,
        arbitraryShell: false,
        isolated: true,
      },
    });
  }
}

async function route_batch(context) {
  const { req, url, queue, reply } = context;
  if (req.method === "POST" && url.pathname === "/v1/execution/batch") {
    if (typeof queue.enqueueBatch !== "function") {
      req.resume();
      return reply(503, {
        error: "Batch execution unavailable",
      });
    }

    let size = 0;
    const chunks = [];

    for await (const chunk of req) {
      size += chunk.length;

      if (size > 65536) {
        req.destroy();
        return;
      }

      chunks.push(chunk);
    }

    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));

    return reply(202, submitExecutionBatch(queue, input));
  }
}

async function route_pipeline(context) {
  const { req, url, queue, reply } = context;
  if (url.pathname === "/v1/execution/pipeline") {
    if (req.method === "POST") {
      if (typeof queue.enqueuePipeline !== "function") {
        req.resume();
        return reply(503, {
          error: "Pipeline execution unavailable",
        });
      }

      let size = 0;
      const chunks = [];

      for await (const chunk of req) {
        size += chunk.length;

        if (size > 65536) {
          req.destroy();
          return;
        }

        chunks.push(chunk);
      }

      const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));

      return reply(202, queue.enqueuePipeline(input));
    }

    if (req.method === "GET") {
      req.resume();

      const repository = url.searchParams.get("repository");
      const operationId = url.searchParams.get("operationId");

      if (
        !repository ||
        !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repository) ||
        !operationId ||
        !/^[a-zA-Z0-9_.:-]{1,128}$/.test(operationId)
      ) {
        return reply(400, {
          error: "Invalid pipeline identity",
        });
      }

      if (typeof queue.getPipeline !== "function") {
        return reply(503, {
          error: "Pipeline execution unavailable",
        });
      }

      const result = queue.getPipeline(repository, operationId);

      return result
        ? reply(200, result)
        : reply(404, { error: "Pipeline not found" });
    }

    req.resume();
    return reply(405, { error: "Method not allowed" });
  }
}

async function route_admission(context) {
  const { req, url, queue, worker, reply } = context;
  if (req.method === "GET" && url.pathname === "/admission") {
    req.resume();
    const admission = queue.admissionStatus();
    const activeIds = worker.activeIds;
    return reply(200, {
      ...admission,
      ...(Array.isArray(activeIds) && Number.isInteger(worker.size)
        ? {
            slots: {
              total: worker.size,
              active: activeIds.length,
              available: Math.max(0, worker.size - activeIds.length),
              activeIds,
            },
          }
        : {}),
    });
  }
}

async function route_info(context) {
  const { req, url, info, storageStatus, reply } = context;
  if (req.method === "GET" && url.pathname === "/info") {
    req.resume();
    return reply(200, {
      ...info,
      ...(storageStatus ? { storage: storageStatus() } : {}),
    });
  }
}

async function route_fileContext(context) {
  const { req, url, fileIndex, reply } = context;
  if (req.method === "POST" && url.pathname === "/v1/files/context") {
    if (!fileIndex) {
      req.resume();
      return reply(503, { error: "File index unavailable" });
    }
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) {
        req.destroy();
        return;
      }
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return reply(200, await fileIndex(input));
  }
}

async function route_submitJob(context) {
  const { req, url, queue, reply } = context;
  if (
    req.method === "POST" &&
    ["/jobs", "/jobs/idempotent"].includes(url.pathname)
  ) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 8192) {
        req.destroy();
        return;
      }
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (
      url.pathname === "/jobs/idempotent" &&
      (typeof input?.idempotencyKey !== "string" ||
        !/^[a-f0-9]{64}$/.test(input.idempotencyKey))
    )
      return reply(400, { error: "Idempotency key required" });
    return reply(202, { id: queue.enqueue(input) });
  }
}

async function route_globalLogs(context) {
  const { req, url, queue, logs, reply } = context;
  if (req.method === "GET" && url.pathname === "/jobs/logs") {
    const page = logs.tail(Number(url.searchParams.get("after") ?? 0));
    return reply(200, {
      ...page,
      events: page.events.map((event) => {
        const job = queue.get(event.jobId);
        return { ...event, repository: job?.repository, task: job?.task };
      }),
    });
  }
}

async function serveArtifact(context, id, action) {
  const { req, res, artifactRoot, reply } = context;
  if (req.method === "GET" && ["artifact", "manifest"].includes(action)) {
    if (
      !artifactRoot ||
      !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)
    )
      return reply(404, { error: "Not found" });
    const directory = join(artifactRoot, id);
    let manifest, file, metadata;
    try {
      manifest = JSON.parse(
        await readFile(join(directory, "manifest.json"), "utf8"),
      );
      file = join(directory, "artifact.tar");
      metadata = await stat(file);
      if (
        !metadata.isFile() ||
        metadata.size !== manifest.bytes ||
        manifest.jobId !== id
      )
        throw new Error("Invalid artifact");
    } catch {
      return reply(404, { error: "Artifact unavailable" });
    }
    if (action === "manifest") return reply(200, manifest);
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": 'attachment; filename="artifact.tar"',
      "Content-Length": metadata.size,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    try {
      await pipeline(createReadStream(file), res);
    } catch {
      res.destroy();
    }
    return;
  }
}

function serveJobMetadata(job, reply) {
  const { result, ...metadata } = job;
  const parsed = result ? JSON.parse(result) : null;

  if (parsed) delete parsed.output;

  return reply(200, {
    ...metadata,
    result: parsed,
  });
}

function serveJobRead(context, id, action, job) {
  const { req, res, url, queue, logs, reply } = context;

  switch (action) {
    case undefined:
      return serveJobMetadata(job, reply);

    case "artifact":
    case "manifest":
      return serveArtifact(context, id, action);

    case "events":
      return streamJobLogs(req, res, {
        id,
        queue,
        logs,
      });

    case "logs":
      return reply(
        200,
        logs.read(
          id,
          Number(url.searchParams.get("after") ?? 0),
          Number(url.searchParams.get("limit") ?? 32),
        ),
      );

    default:
      return reply(405, {
        error: "Method not allowed",
      });
  }
}

async function route_jobRoutes(context) {
  const { req, url, queue, worker, reply } = context;

  const match =
    /^\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel|events|artifact|manifest))?$/.exec(
      url.pathname,
    );

  if (!match) {
    return reply(404, { error: "Not found" });
  }

  const [, id, action] = match;
  const job = queue.get(id);

  if (!job) {
    return reply(404, { error: "Not found" });
  }

  if (req.method === "GET") {
    return serveJobRead(context, id, action, job);
  }

  if (req.method === "POST" && action === "cancel") {
    req.resume();

    const accepted = worker.cancel(id);

    return reply(accepted ? 202 : 409, {
      accepted,
    });
  }

  return reply(405, {
    error: "Method not allowed",
  });
}

const safeErrors = {
  "Repository outside configured owner scope or invalid":
    "invalid_repository_scope",
  "Immutable commit SHA required": "invalid_sha",
  "Unsupported task": "unsupported_task",
  "Invalid CLI arguments": "invalid_cli_arguments",
  "Invalid input": "invalid_input",
  "Invalid batch input": "invalid_batch_input",
  "Invalid session input": "invalid_session_input",
  "Invalid session identity": "invalid_session_identity",
  "Invalid session execution": "invalid_session_execution",

  "Invalid pipeline input": "invalid_pipeline_input",
  "Invalid pipeline job": "invalid_pipeline_job",
  "Invalid pipeline dependencies": "invalid_pipeline_dependencies",
  "Pipeline dependency cycle": "pipeline_dependency_cycle",

  "Invalid batch job": "invalid_batch_job",
  "Invalid batch size": "invalid_batch_size",
  "Invalid batch idempotency key": "invalid_batch_key",
};

function handleValidationError(error, reply) {
  if (error instanceof SyntaxError) {
    return reply(400, {
      error: "Invalid JSON request",
      code: "invalid_json",
    });
  }

  const message = error?.message;

  if (Object.hasOwn(safeErrors, message)) {
    return reply(400, {
      error: message,
      code: safeErrors[message],
    });
  }

  return reply(500, {
    error: "Runner operation failed",
    code: "runner_internal_error",
  });
}

function handleRunnerError(error, reply) {
  const message = error?.message;

  if (message === "Session not found") {
    return reply(404, {
      error: "Session not found",
    });
  }

  if (
    message === "Session is not open" ||
    message === "Session execution limit reached"
  ) {
    return reply(409, { error: message });
  }

  switch (error?.code) {
    case "IDEMPOTENCY_CONFLICT":
      return reply(409, {
        error: "Idempotency key already used",
      });

    case "RUNNER_STORAGE_MAINTENANCE":
      return reply(503, {
        error: "Runner storage maintenance",
        code: "storage_maintenance",
        retryable: true,
      });

    case "RUNNER_DRAINING":
      return reply(503, {
        error: "Runner is draining",
        code: "runner_draining",
      });

    default:
      return handleValidationError(error, reply);
  }
}

async function dispatchRunnerRequest(context) {
  if (await handleSessionRequest(context)) return;

  const handlers = [
    route_capabilities,
    route_batch,
    route_pipeline,
    route_admission,
    route_info,
    route_fileContext,
    route_submitJob,
    route_globalLogs,
  ];

  for (const handler of handlers) {
    await handler(context);

    if (context.res.headersSent || context.res.destroyed) {
      return;
    }
  }

  return route_jobRoutes(context);
}
