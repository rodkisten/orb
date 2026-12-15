import { createHash } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";

const digest = (payload) => createHash("sha256").update(payload).digest("hex");

function publicSession(session) {
  const { lease_id, ...result } = session;
  return result;
}

export function createSessionManager({
  registry,
  checkpoints,
  allowedRepositories,
  execute,
  ensureImage,
  assertCapacity = () => {},
  maxConcurrent = 2,
}) {
  const allowed = new Set(allowedRepositories);
  const active = new Map();
  const operations = new Set();

  function track(operation) {
    operations.add(operation);

    const finished = () => operations.delete(operation);

    operation.then(finished, finished);

    return operation;
  }

  async function idle() {
    while (operations.size) await Promise.allSettled([...operations]);
  }

  let stopping = false;

  if (
    !Number.isSafeInteger(maxConcurrent) ||
    maxConcurrent < 1 ||
    maxConcurrent > 4
  )
    throw new Error("Invalid session concurrency");

  function get(id) {
    const session = registry.get(id);

    if (!session || !allowed.has(session.repository))
      throw new Error("Session not found");

    return session;
  }

  function describe(id) {
    const session = get(id);

    return {
      ...publicSession(session),
      checkpointGeneration: checkpoints.head(id),
    };
  }

  function list({ repository } = {}) {
    if (repository && !allowed.has(repository))
      throw new Error("Repository not allowed");

    return registry
      .list({ repository })
      .filter((session) => allowed.has(session.repository))
      .map((session) => describe(session.id));
  }

  function create(input) {
    if (stopping) throw new Error("Session manager stopping");

    if (!allowed.has(input.repository))
      throw new Error("Repository not allowed");

    assertCapacity();

    const session = registry.create(input);

    registry.markReady(session.id);

    return describe(session.id);
  }

  async function run(id, argv, options = {}) {
    if (stopping) throw new Error("Session manager stopping");

    if (active.size >= maxConcurrent)
      throw new Error("Session execution capacity reached");

    const session = get(id);

    const input = {
      repository: session.repository,
      sha: session.base_sha,
      task: "dev-exec-patch",
      args: argv,
    };

    createExecutionPlan(input, allowedRepositories);

    assertCapacity();

    const { leaseId } = registry.acquire(id);
    const controller = new AbortController();

    active.set(id, controller);

    const abort = () => controller.abort();

    options.signal?.addEventListener("abort", abort, {
      once: true,
    });

    if (options.signal?.aborted) abort();

    let cleanupConfirmed = true;

    try {
      controller.signal.throwIfAborted();

      const generation = checkpoints.head(id);
      const previous = checkpoints.read(id, generation);

      if (generation > 0 && !previous)
        throw new Error("Checkpoint head missing");

      if (previous && previous.base_sha !== session.base_sha)
        throw new Error("Checkpoint base SHA mismatch");

      const payload = previous?.payload ?? Buffer.alloc(0);

      await ensureImage(session.repository, session.base_sha, {
        signal: controller.signal,
      });

      controller.signal.throwIfAborted();

      assertCapacity();

      cleanupConfirmed = false;

      const result = await execute(input, {
        sessionCheckpoint: payload,
        signal: controller.signal,
        onOutput: options.onOutput,
        onCommand: options.onCommand,
      });

      cleanupConfirmed = result.cleanupConfirmed === true;

      const { sessionCheckpoint, ...diagnostics } = result;

      if (!cleanupConfirmed)
        return {
          ...diagnostics,
          status: "failed",
          reason: "session_cleanup_unconfirmed",
          checkpointGeneration: generation,
        };

      if (result.status !== "succeeded" || controller.signal.aborted)
        return {
          ...diagnostics,
          status: controller.signal.aborted ? "canceled" : result.status,
          checkpointGeneration: generation,
        };

      if (
        !Buffer.isBuffer(sessionCheckpoint?.payload) ||
        digest(sessionCheckpoint.payload) !== sessionCheckpoint.sha256
      )
        throw new Error("Invalid executor checkpoint");

      controller.signal.throwIfAborted();

      const checkpoint = await checkpoints.publish({
        sessionId: id,
        baseSha: session.base_sha,
        expectedGeneration: generation,
        payload: sessionCheckpoint.payload,
      });

      return {
        ...diagnostics,
        checkpoint,
        checkpointGeneration: checkpoint.generation,
      };
    } finally {
      options.signal?.removeEventListener("abort", abort);

      active.delete(id);

      if (cleanupConfirmed) registry.release(id, leaseId);
      else registry.failLease(id, leaseId);
    }
  }

  function cancel(id) {
    get(id);

    const controller = active.get(id);

    if (!controller) return false;

    controller.abort();

    return true;
  }

  function history(id) {
    get(id);
    return checkpoints.history(id);
  }

  function read(id, generation) {
    const session = get(id);

    const checkpoint = checkpoints.read(id, generation);

    if (checkpoint && checkpoint.base_sha !== session.base_sha)
      throw new Error("Checkpoint base SHA mismatch");

    return checkpoint;
  }

  async function rollback(id, generation) {
    if (stopping) throw new Error("Session manager stopping");

    get(id);

    const { leaseId } = registry.acquire(id);

    try {
      return await checkpoints.rollback({
        sessionId: id,
        generation,
        expectedGeneration: checkpoints.head(id),
      });
    } finally {
      registry.release(id, leaseId);
    }
  }

  function closeInternal(id) {
    const session = registry.get(id);

    if (!session) throw new Error("Session not found");

    if (session.state === "closed") return publicSession(session);

    if (session.state !== "closing") registry.beginClose(id);

    checkpoints.remove(id);

    return publicSession(registry.finishClose(id));
  }

  function close(id) {
    get(id);

    if (active.has(id)) throw new Error("Session is busy");

    return closeInternal(id);
  }

  function collect() {
    registry.expire();

    const closed = [];

    for (const session of registry.list()) {
      if (session.state === "expired" || session.state === "closing") {
        closeInternal(session.id);
        closed.push(session.id);
      }
    }

    return {
      closed,
      storage: checkpoints.usage(),
    };
  }

  function stop() {
    stopping = true;

    for (const controller of active.values()) controller.abort();
  }

  return {
    create,
    get: describe,
    list,
    run: (...args) => track(run(...args)),
    cancel,
    history,
    read,
    rollback: (...args) => track(rollback(...args)),
    close,
    collect,
    stop,
    idle,
    async shutdown() {
      stop();
      await idle();
    },
    get pendingOperations() {
      return operations.size;
    },
    get activeCount() {
      return active.size;
    },
  };
}
