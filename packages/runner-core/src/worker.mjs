import { executePreparedImage } from "./executor.mjs";

export function createWorker({ queue, images, logs, allowedRepositories, execute = executePreparedImage }) {
  let active = null;
  let stopping = false;
  return {
    async tick() {
      if (active || stopping) return false;
      const job = queue.claim();
      if (!job) return false;
      const controller = new AbortController();
      active = { id: job.id, controller };
      try {
        let result;
        try {
          result = await execute({repository:job.repository,sha:job.sha,task:job.task},{
            allowedRepositories,
            resolvePreparedImage: (repo,sha) => images.resolve(repo,sha),
            signal: controller.signal,
            onOutput: (stream, chunk) => logs?.append(job.id, stream, chunk),
          });
        } catch {
          result = {status:"failed",reason:"execution_unconfirmed"};
        }
        if (!queue.finish(job.id,result)) throw new Error("Job completion conflict");
        return true;
      } finally { active = null; }
    },
    cancel(id) {
      if (active?.id === id) { active.controller.abort(); return true; }
      return queue.cancelQueued(id);
    },
    stop() { stopping = true; active?.controller.abort(); },
    get activeId() { return active?.id ?? null; },
  };
}
