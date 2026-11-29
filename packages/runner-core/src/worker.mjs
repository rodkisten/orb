import { classifyRunnerError } from "./diagnostics.mjs";
import { executePreparedImage } from "./executor.mjs";

export function createWorker({
  queue,
  images,
  logs,
  allowedRepositories,
  prepare,
  ensureImage,
  execute = executePreparedImage,
}) {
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
          result = await execute(
            { repository: job.repository, sha: job.sha, task: job.task },
            {
              allowedRepositories,
              resolvePreparedImage: async (repo, sha) => {
                let image;
                try {
                  image = images.resolve(repo, sha);
                } catch (error) {
                  if (!prepare || error.message !== "Commit image not prepared")
                    throw error;
                  await prepare({ repository: repo, sha }, controller.signal);
                  image = images.resolve(repo, sha);
                }
                controller.signal.throwIfAborted();
                await ensureImage?.(image, controller.signal);
                return image;
              },
              signal: controller.signal,
              onOutput: (stream, chunk) => logs?.append(job.id, stream, chunk),
            },
          );
        } catch (error) {
          if (controller.signal.aborted) {
            result = { status: "canceled" };
          } else {
            const diagnostic = classifyRunnerError(error);
            try {
              logs?.append(
                job.id,
                "stderr",
                Buffer.from(
                  "[orb-runner] " + JSON.stringify(diagnostic) + "\n",
                ),
              );
            } catch {}
            result = { status: "failed", reason: diagnostic.code };
          }
        }
        if (!queue.finish(job.id, result))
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
      return queue.cancelQueued(id);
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
