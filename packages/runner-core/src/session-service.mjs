export function createSessionService({
  manager,
  queue,
  admission,
  storage,
  logs,
}) {
  const operations = new Map();
  const busyError = () => Object.assign(new Error('Session is busy'), { code: 'SESSION_BUSY' });
  let stopping = false;

  function assertAdmission() {
    if (stopping || queue.admissionStatus().draining)
      throw Object.assign(new Error("Runner is draining"), {
        code: "RUNNER_DRAINING",
      });
  }

  function create(input) {
    assertAdmission();
    return manager.create(input);
  }

  function submit(id, argv) {
    assertAdmission();

    const session = manager.get(id);

    if (session.state !== "ready" || operations.has(id))
      throw busyError();

    const controller = new AbortController();

    const jobId = queue.beginSessionOperation({
      repository: session.repository,
      sha: session.base_sha,
    });

    const operation = {
      jobId,
      controller,
      promise: null,
    };

    operations.set(id, operation);

    operation.promise = (async () => {
      let result;

      try {
        result = await admission.run(
          async () => {
            while (true) {
              controller.signal.throwIfAborted();

              const outcome = await storage.run(() =>
                manager.run(id, argv, {
                  signal: controller.signal,
                  onOutput: (stream, chunk, event) =>
                    logs.append(jobId, stream, chunk, event),
                  onCommand: (event) => logs.command?.(jobId, event),
                }),
              );

              if (outcome !== false) return outcome;

              await new Promise((resolve) => setTimeout(resolve, 250));
            }
          },
          { signal: controller.signal },
        );
      } catch {
        result = {
          status: controller.signal.aborted ? "canceled" : "failed",
          reason: "session_operation_failed",
        };
      } finally {
        try {
          if (
            !queue.finish(
              jobId,
              result ?? {
                status: "failed",
              },
            )
          )
            throw new Error("Session completion conflict");
        } finally {
          operations.delete(id);
        }
      }
    })();

    operation.promise.catch(() => {});

    return { id: jobId, sessionId: id };
  }

  function cancelJob(jobId) {
    for (const operation of operations.values()) {
      if (operation.jobId === jobId) {
        operation.controller.abort();
        return true;
      }
    }

    return false;
  }

  function cancel(id) {
    manager.get(id);

    const operation = operations.get(id);

    if (!operation) return false;

    operation.controller.abort();

    return true;
  }

  async function rollback(id, generation) {
    assertAdmission();

    if (operations.has(id)) throw busyError();

    const session = manager.get(id);

    const jobId = queue.beginSessionOperation({
      repository: session.repository,
      sha: session.base_sha,
    });

    let status = "failed";

    try {
      const result = await manager.rollback(id, generation);
      status = "succeeded";
      return result;
    } finally {
      queue.finish(jobId, { status });
    }
  }

  function close(id) {
    if (operations.has(id)) throw busyError();

    return manager.close(id);
  }

  async function stop() {
    stopping = true;

    for (const operation of operations.values()) operation.controller.abort();

    manager.stop();

    await Promise.allSettled([...operations.values()].map((op) => op.promise));

    await manager.shutdown();
  }

  return {
    create,
    submit,
    cancel,
    cancelJob,
    rollback,
    close,
    stop,
    get: manager.get,
    list: manager.list,
    history: manager.history,
    read: manager.read,
    get activeCount() {
      return operations.size;
    },
  };
}
