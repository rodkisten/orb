import { executeHostJob } from "./executor.mjs";

export function createHostWorker({
  store,
  projects,
  dataDirectory,
  stateDirectory,
  path,
  env,
  execute = executeHostJob,
}) {
  let active = null;
  let stopping = false;

  return {
    async tick() {
      if (active || stopping) return false;
      const job = store.claim();
      if (!job) return false;
      const controller = new AbortController();
      active = { id: job.id, controller };
      try {
        const result = await execute(
          {
            project: projects.get(job.project),
            recipe: job.recipe,
            mode: job.mode ?? "synced",
            exec: job.exec_payload ? JSON.parse(job.exec_payload) : null,
            jobId: job.id,
          },
          {
            dataDirectory,
            stateDirectory,
            path,
            env,
            signal: controller.signal,
            onOutput: (stream, chunk) => store.append(job.id, stream, chunk),
          },
        );
        if (!store.finish(job.id, result))
          throw new Error("Job completion conflict");
        return true;
      } finally {
        active = null;
      }
    },
    cancel(id) {
      if (active?.id === id) {
        active.controller.abort();
        return true;
      }
      return store.cancelQueued(id);
    },
    stop() {
      stopping = true;
      active?.controller.abort();
    },
    get activeId() {
      return active?.id ?? null;
    },
  };
}
