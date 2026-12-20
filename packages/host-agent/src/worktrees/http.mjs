import { randomUUID } from "node:crypto";

const MAX_BODY = 2 * 1024 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const MAX_ACTIVE = 4;

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

const repositoryPattern = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9_.-]{1,100}$/;

const operations = Object.freeze({
  create: ["project", "branch", "baseSha", "operationId"],
  list: [],
  "gc-plan": [],
  pin: [],
  unpin: [],
  status: [],
  tree: ["path", "depth", "limit"],
  search: ["query", "path", "caseSensitive", "limit", "context"],
  read: ["path", "startLine", "lineCount"],
  write: ["path", "content", "expectedHash"],
  patch: ["path", "replacements", "expectedHash"],
  mkdir: ["path"],
  move: ["path", "destination", "expectedHash"],
  delete: ["path", "expectedHash"],
  diff: [],
  snapshot: [],
  changeset: ["fingerprint"],
  reconcile: ["fingerprint", "remoteSha", "operationId"],
  run: ["recipe", "fingerprint"],
  discard: [],
});

const noInput = new Set(["status", "diff", "snapshot", "discard"]);

const publicErrors = new Set([
  "INVALID_WORKTREE_ID",
  "RECONCILE_UNSUPPORTED_ENTRY",
  "RECONCILE_BLOB_LIMIT",
  "RECONCILE_INVALID_CONTENT",
  "RECONCILE_SNAPSHOT_MISMATCH",
  "RECONCILE_DUPLICATE_PATH",
  "WORKTREE_RECIPE_NOT_ALLOWED",
  "WORKTREE_VALIDATION_REQUIRED",
  "INVALID_SNAPSHOT_FINGERPRINT",
  "SNAPSHOT_FINGERPRINT_MISMATCH",
  "INVALID_SNAPSHOT_OBJECT",
  "CHANGESET_INVALID_DIFF",
  "CHANGESET_FILE_LIMIT",
  "CHANGESET_DUPLICATE_PATH",
  "CHANGESET_UNSUPPORTED_CHANGE",
  "CHANGESET_UNSUPPORTED_MODE",
  "CHANGESET_INVALID_BLOB",
  "CHANGESET_BLOB_LIMIT",
  "CHANGESET_INVALID_CONTENT",
  "CHANGESET_BLOB_MISMATCH",
  "CHANGESET_PAYLOAD_LIMIT",
  "INVALID_OPERATION_ID",
  "WORKTREE_NOT_FOUND",
  "WORKTREE_NOT_READY",
  "WORKTREE_HAS_JOB_LEASES",
  "WORKTREE_BUSY",
  "WORKTREE_OPERATION_CONFLICT",
  "WORKTREE_STATE_CONFLICT",
  "WORKTREE_PROJECT_LIMIT",
  "WORKTREE_GLOBAL_LIMIT",
  "WORKTREE_DISK_LOW",
  "WORKTREE_IGNORED_PATH",
  "WORKTREE_BASE_CHANGED",
  "WORKTREE_HAS_UNPUBLISHED_CHANGES",
  "WORKTREE_HAS_IGNORED_FILES",
  "PROJECT_NOT_ALLOWED",
  "REPOSITORY_ORIGIN_MISMATCH",
  "REMOTE_HEAD_CHANGED",
  "FILE_VERSION_CONFLICT",
  "SNAPSHOT_PROTECTED_PATH",
  "SNAPSHOT_CHANGE_LIMIT",
  "SNAPSHOT_TOTAL_LIMIT",
  "SNAPSHOT_ENTRY_LIMIT",
  "SNAPSHOT_SCAN_LIMIT",
  "SNAPSHOT_FILE_LIMIT",
  "SNAPSHOT_BINARY_FILE",
  "SNAPSHOT_CONCURRENT_CHANGE",
  "SNAPSHOT_UNSUPPORTED_CHANGE",
  "INVALID_EXPLORER_LIMIT",
  "INVALID_SEARCH_QUERY",
]);

function statusFor(code) {
  if (code === "WORKTREE_NOT_FOUND") return 404;
  if (code === "WORKTREE_VALIDATION_REQUIRED") return 409;
  if (code === "PROJECT_NOT_ALLOWED") return 403;
  if (code === "WORKTREE_BUSY") return 429;
  if (code === "WORKTREE_DISK_LOW") return 507;

  if (
    code.includes("CONFLICT") ||
    code.includes("CHANGED") ||
    code.includes("UNPUBLISHED") ||
    code.includes("IGNORED_FILES") ||
    code === "WORKTREE_HAS_JOB_LEASES" ||
    code === "WORKTREE_NOT_READY"
  )
    return 409;

  return 400;
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

async function readBody(req) {
  const chunks = [];
  let bytes = 0;

  for await (const chunk of req) {
    bytes += chunk.length;

    if (bytes > MAX_BODY) throw new Error("WORKTREE_PAYLOAD_LIMIT");

    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("INVALID_JSON");
  }
}

function publicSession(value) {
  return {
    id: value.id,
    project: value.project,
    repository: value.repository,
    branch: value.branch,
    base_sha: value.base_sha,
    state: value.state,
    created_at: value.created_at,
    updated_at: value.updated_at,
    pinned: value.pinned === 1,
  };
}

export function createWorktreeHandler({
  engine,
  projects,
  inspectExternal,
  gcPolicy,
}) {
  let active = 0;

  return async function handle(req, reply, url) {
    if (req.method !== "POST") {
      req.resume();

      return reply(405, {
        error: "METHOD_NOT_ALLOWED",
      });
    }

    if (active >= MAX_ACTIVE) {
      req.resume();

      return reply(429, {
        error: "WORKTREE_GATEWAY_BUSY",
        retryable: true,
      });
    }

    active++;

    const operation = url.pathname.slice("/worktrees/".length);

    try {
      if (!Object.hasOwn(operations, operation))
        return reply(404, {
          error: "UNKNOWN_WORKTREE_OPERATION",
        });

      const input = await readBody(req);

      if (!object(input))
        return reply(400, {
          error: "INVALID_INPUT",
        });

      const { repository, id, ...args } = input;

      if (typeof repository !== "string" || !repositoryPattern.test(repository))
        return reply(400, {
          error: "INVALID_REPOSITORY",
        });

      const allowed = operations[operation];

      if (Object.keys(args).some((key) => !allowed.includes(key)))
        return reply(400, {
          error: "UNKNOWN_INPUT_FIELD",
        });

      const matchingProjects = [...projects.values()].filter(
        (project) =>
          project.repository.toLowerCase() === repository.toLowerCase(),
      );

      if (!matchingProjects.length)
        return reply(403, {
          error: "PROJECT_NOT_ALLOWED",
        });

      if (
        ["changeset", "run", "reconcile"].includes(operation) &&
        (typeof args.fingerprint !== "string" ||
          !/^[a-f0-9]{64}$/.test(args.fingerprint))
      )
        return reply(400, {
          error: "INVALID_SNAPSHOT_FINGERPRINT",
        });

      if (operation === "reconcile") {
        if (
          typeof args.remoteSha !== "string" ||
          !/^[a-f0-9]{40}$/.test(args.remoteSha)
        )
          return reply(400, { error: "INVALID_BASE_SHA" });
        if (
          typeof args.operationId !== "string" ||
          !/^[A-Za-z0-9_.-]{8,100}$/.test(args.operationId)
        )
          return reply(400, { error: "INVALID_OPERATION_ID" });
      }

      let result;

      if (operation === "create") {
        const project = projects.get(args.project);

        if (
          !project ||
          project.repository.toLowerCase() !== repository.toLowerCase()
        )
          return reply(403, {
            error: "PROJECT_NOT_ALLOWED",
          });

        if (
          typeof args.operationId !== "string" ||
          !/^[A-Za-z0-9_.-]{8,100}$/.test(args.operationId)
        )
          return reply(400, {
            error: "INVALID_OPERATION_ID",
          });

        result = publicSession(await engine.create(args));
      } else if (operation === "gc-plan") {
        const plan = await engine.gcPlan({
          repository,
          inspectExternal,
          policy: gcPolicy,
        });
        result = {
          sessions: plan.filter((item) => {
            const session = engine.lookup(item.id);
            return (
              session &&
              matchingProjects.some(
                (project) => project.name === session.project,
              )
            );
          }),
        };
      } else if (operation === "list") {
        result = {
          sessions: engine
            .list()
            .filter(
              (session) =>
                session.repository.toLowerCase() === repository.toLowerCase() &&
                matchingProjects.some(
                  (project) => project.name === session.project,
                ),
            )
            .map(publicSession),
        };
      } else {
        if (typeof id !== "string" || !uuid.test(id))
          return reply(400, {
            error: "INVALID_WORKTREE_ID",
          });

        // Autoriza antes de consultar conteúdo
        // ou executar qualquer mutação.
        const session = engine.lookup(id);

        if (
          !session ||
          session.repository.toLowerCase() !== repository.toLowerCase() ||
          !matchingProjects.some((project) => project.name === session.project)
        )
          return reply(404, {
            error: "WORKTREE_NOT_FOUND",
          });

        if (operation === "pin" || operation === "unpin") {
          result = publicSession(
            await engine.setPinned(id, operation === "pin"),
          );
        } else if (noInput.has(operation)) {
          result = await engine[operation](id);
        } else {
          result = await engine[operation](id, args);
          if (operation === "changeset") {
            result = {
              ...result,
              branch: session.branch,
            };
          }
        }
      }

      const payload = {
        repository,
        operation,
        result,
      };

      if (Buffer.byteLength(JSON.stringify(payload)) > MAX_RESPONSE)
        return reply(413, {
          error: "WORKTREE_RESPONSE_LIMIT",
        });

      return reply(200, payload);
    } catch (error) {
      const code = error?.message;

      if (code === "WORKTREE_PAYLOAD_LIMIT") return reply(413, { error: code });

      if (code === "INVALID_JSON") return reply(400, { error: code });

      if (publicErrors.has(code))
        return reply(statusFor(code), {
          error: code,
          retryable: code === "WORKTREE_BUSY",
        });

      // Nunca retorna stderr, caminhos absolutos,
      // stack traces ou credenciais do Host Agent.
      const diagnosticId = randomUUID();
      console.error(
        JSON.stringify({
          event: "worktree_operation_failed",
          diagnosticId,
          operation: Object.hasOwn(operations, operation)
            ? operation
            : "unknown",
        }),
      );

      return reply(500, {
        error: "WORKTREE_OPERATION_FAILED",
        diagnosticId,
        retryable: false,
      });
    } finally {
      active--;
    }
  };
}
