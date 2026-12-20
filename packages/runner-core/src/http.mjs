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
  sessions,
  diagnostics,
}) {
  if (typeof token !== "string" || token.length < 32)
    throw new Error("Runner token must contain at least 32 characters");
  const expected = digest("Bearer " + token);
  return createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    async (req, res) => {
      const reply = (status, value) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(value));
      };
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
        req.resume();
        return reply(401, { error: "Unauthorized" });
      }
      try {
        const url = new URL(req.url, "http://localhost");

        if (
          url.pathname === "/sessions" ||
          url.pathname.startsWith("/sessions/")
        ) {
          if (!sessions) return reply(503, { error: "Sessions unavailable" });

          const match =
            /^\/sessions(?:\/([a-f0-9-]{36})(?:\/(run|cancel|history|rollback|close|patch))?)?$/.exec(
              url.pathname,
            );

          if (!match) return reply(404, { error: "Not found" });

          const [, id, action] = match;

          let body = {};

          if (req.method === "POST") {
            const chunks = [];
            let bytes = 0;

            for await (const chunk of req) {
              bytes += chunk.length;
              if (bytes > 8192) {
                req.destroy();
                return;
              }
              chunks.push(chunk);
            }

            if (bytes)
              body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } else {
            req.resume();
          }

          if (req.method === "GET") {
            if (!id)
              return reply(
                200,
                sessions.list({
                  repository: url.searchParams.get("repository") || undefined,
                }),
              );

            if (!action) return reply(200, sessions.get(id));

            if (action === "history") return reply(200, sessions.history(id));

            if (action === "patch") {
              const generation = url.searchParams.get("generation");
              const offset = Number(url.searchParams.get("offset") ?? 0);
              const limit = Number(url.searchParams.get("limit") ?? 8192);

              if (
                !Number.isSafeInteger(offset) ||
                offset < 0 ||
                !Number.isSafeInteger(limit) ||
                limit < 1 ||
                limit > 16384
              )
                return reply(400, { error: "Invalid patch range" });

              const checkpoint = sessions.read(
                id,
                generation === null ? undefined : Number(generation),
              );

              if (!checkpoint)
                return reply(404, { error: "Checkpoint unavailable" });

              const { payload, ...metadata } = checkpoint;

              if (offset > payload.length)
                return reply(400, { error: "Invalid patch offset" });

              const end = Math.min(payload.length, offset + limit);

              return reply(200, {
                ...metadata,
                offset,
                nextOffset: end,
                hasMore: end < payload.length,
                data: payload.subarray(offset, end).toString("base64"),
              });
            }
          }

          if (req.method === "POST") {
            if (!id) return reply(201, sessions.create(body));

            if (action === "run")
              return reply(202, sessions.submit(id, body.argv));

            if (action === "cancel")
              return reply(200, { accepted: sessions.cancel(id) });

            if (action === "rollback")
              return reply(200, await sessions.rollback(id, body.generation));

            if (action === "close") return reply(200, sessions.close(id));
          }

          return reply(405, { error: "Method not allowed" });
        }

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
            ...(diagnostics ? { diagnostics: diagnostics() } : {}),
          });
        }
        if (req.method === "GET" && url.pathname === "/info") {
          req.resume();
          return reply(200, {
            ...info,
            ...(storageStatus ? { storage: storageStatus() } : {}),
          });
        }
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
        const match =
          /^\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel|events|artifact|manifest))?$/.exec(
            url.pathname,
          );
        if (!match) return reply(404, { error: "Not found" });
        const [, id, action] = match;
        const job = queue.get(id);
        if (!job) return reply(404, { error: "Not found" });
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
            const patch = manifest.kind === "git-patch";

            if (
              patch &&
              (manifest.repository !== job.repository ||
                manifest.baseSha !== job.sha ||
                manifest.filename !== "changes.patch" ||
                job.state !== "succeeded")
            )
              throw new Error("Invalid patch identity");

            if (manifest.kind && !patch && manifest.kind !== "archive")
              throw new Error("Invalid artifact kind");

            file = join(directory, patch ? "changes.patch" : "artifact.tar");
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
            "Content-Disposition":
              manifest.kind === "git-patch"
                ? 'attachment; filename="changes.patch"'
                : 'attachment; filename="artifact.tar"',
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
        if (req.method === "GET" && !action) {
          const { result, ...metadata } = job;
          const parsed = result ? JSON.parse(result) : null;
          if (parsed) delete parsed.output;
          return reply(200, { ...metadata, result: parsed });
        }
        if (req.method === "GET" && action === "events") {
          return streamJobLogs(req, res, { id, queue, logs });
        }
        if (req.method === "GET" && action === "logs") {
          return reply(
            200,
            logs.read(
              id,
              Number(url.searchParams.get("after") ?? 0),
              Number(url.searchParams.get("limit") ?? 32),
            ),
          );
        }
        if (req.method === "POST" && action === "cancel") {
          req.resume();
          const accepted = sessions?.cancelJob(id) || worker.cancel(id);
          return reply(accepted ? 202 : 409, { accepted });
        }
        return reply(405, { error: "Method not allowed" });
      } catch (error) {
        if (error?.code === "SESSION_BUSY")
          return reply(409, { error: "Session is busy", code: "session_busy" });
        if (error?.code === "IDEMPOTENCY_CONFLICT")
          return reply(409, { error: "Idempotency key already used" });
        if (error?.code === "RUNNER_STORAGE_MAINTENANCE")
          return reply(503, {
            error: "Runner storage maintenance",
            code: "storage_maintenance",
            retryable: true,
          });
        if (error?.code === "RUNNER_DRAINING")
          return reply(503, {
            error: "Runner is draining",
            code: "runner_draining",
          });
        // Emit only known validation reasons. Never expose stack traces, paths,
        // tokens or unexpected infrastructure exception messages to clients.
        const safeErrors = {
          "Repository outside configured owner scope or invalid":
            "invalid_repository_scope",
          "Immutable commit SHA required": "invalid_sha",
          "Unsupported task": "unsupported_task",
          "Invalid CLI arguments": "invalid_cli_arguments",
          "Invalid input": "invalid_input",
        };
        const code =
          error instanceof SyntaxError
            ? "invalid_json"
            : Object.hasOwn(safeErrors, error?.message)
              ? safeErrors[error.message]
              : undefined;
        return reply(code ? 400 : 500, {
          error:
            code === "invalid_json"
              ? "Invalid JSON request"
              : code
                ? error.message
                : "Runner operation failed",
          code: code ?? "runner_internal_error",
        });
      }
    },
  );
}
