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
        const stage = (name, detail = {}) => {
          try {
            logs?.append(
              job.id,
              "stderr",
              Buffer.from(
                "[orb-runner] " +
                  JSON.stringify({ stage: name, ...detail }) +
                  "\n",
              ),
            );
          } catch {}
        };
        try {
          stage("resolving_image", { task: job.task });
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
                  stage("preparing_image");
                  await prepare({ repository: repo, sha }, controller.signal);
                  image = images.resolve(repo, sha);
                  stage("image_prepared");
                }
                controller.signal.throwIfAborted();
                stage("ensuring_image");
                try {
                  await ensureImage?.(image, controller.signal);
                } catch (error) {
                  controller.signal.throwIfAborted();
                  if (
                    !prepare ||
                    !image.startsWith("sha256:") ||
                    error.message !== "Prepared image unavailable" ||
                    !images.invalidateLocal
                  )
                    throw error;
                  images.invalidateLocal(repo, sha, image);
                  stage("rebuilding_local_image");
                  await prepare({ repository: repo, sha }, controller.signal);
                  image = images.resolve(repo, sha);
                  await ensureImage?.(image, controller.signal);
                }
                stage("image_ready");
                return image;
              },
              signal: controller.signal,
              onOutput: (stream, chunk, event) =>
                logs?.append(job.id, stream, chunk, event),
              onCommand: (event) => logs?.command?.(job.id, event),
            },
          );
          stage("execution_finished", { status: result.status });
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
