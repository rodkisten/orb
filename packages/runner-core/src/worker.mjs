import { reportRunnerError } from "./report-error.mjs";
import { classifyRunnerError } from "./diagnostics.mjs";
import { executePreparedImage } from "./executor.mjs";
import { resolvePreparedImage } from "./prepared-image.mjs";
import { createPhaseScope, normalizePhaseTimeouts } from "./phase-timeout.mjs";

export function createWorker({
  queue,
  images,
  logs,
  allowedRepositories,
  prepare,
  ensureImage,
  assertCapacity = () => {},
  execute = executePreparedImage,
  executorId = null,
  heartbeatMs = 5000,
  setIntervalFn = setInterval,
  clearIntervalFn = clearInterval,
  phaseTimeouts: phaseTimeoutsInput = {},
}) {
  const phaseTimeouts = normalizePhaseTimeouts(phaseTimeoutsInput);
  let active = null;
  let stopping = false;
  return {
    async tick() {
      if (active || stopping) return false;
      const job = queue.claim(executorId);
      if (!job) return false;
      const controller = new AbortController();
      active = { id: job.id, controller };
      // Persist a liveness heartbeat so stalls and orphaned executors are
      // distinguishable from freshly claimed work.
      const heartbeat = () => {
        try {
          queue.heartbeat?.(job.id, { executorId });
        } catch {}
      };
      const heartbeatTimer =
        Number.isFinite(heartbeatMs) && heartbeatMs > 0
          ? setIntervalFn(heartbeat, heartbeatMs)
          : null;
      heartbeatTimer?.unref?.();
      try {
        let result;
        const stage = (name, detail = {}) => {
          // Renew the lease whenever a new phase starts and record the phase.
          try {
            queue.heartbeat?.(job.id, { stage: name, executorId });
          } catch {}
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
          assertCapacity();
          stage("resolving_image", {
            task: job.task,
            queueDurationMs: Math.max(0, job.started_at - job.created_at),
          });
          result = await execute(
            {
              repository: job.repository,
              sha: job.sha,
              task: job.task,
              ...(job.cli_args != null
                ? { args: JSON.parse(job.cli_args) }
                : {}),
            },
            {
              allowedRepositories,
              jobId: job.id,
              resolvePreparedImage: (repo, sha) => {
                const scope = createPhaseScope(
                  controller.signal,
                  "preparation",
                  phaseTimeouts.preparation,
                );
                return scope
                  .run((sig) =>
                    resolvePreparedImage(
                      {
                        images,
                        prepare,
                        ensureImage,
                        assertCapacity,
                        stage,
                        signal: sig,
                      },
                      repo,
                      sha,
                    ),
                  )
                  .finally(() => scope.dispose());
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
            result = {
              status: "failed",
              reason: diagnostic.code,
              ...(diagnostic.retryable
                ? { retryable: true, storage: diagnostic.storage }
                : {}),
            };
          }
        }
        if (!queue.finish(job.id, result)) {
          reportRunnerError(job, "completion_conflict");
          throw new Error("Job completion conflict");
        }
        if (result.status === "failed")
          reportRunnerError(job, result.reason ?? "task_failed");
        return true;
      } finally {
        if (heartbeatTimer) clearIntervalFn(heartbeatTimer);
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
