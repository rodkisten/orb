import { createHash } from "node:crypto";

const identityPattern = /^[a-zA-Z0-9_.:-]{1,128}$/;
const repositoryPattern = /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/;
const shaPattern = /^[a-f0-9]{40}$/;

function validateKeys(value, allowed) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !allowed.includes(key))
  ) {
    throw new Error("Invalid batch input");
  }
}

function hash(value) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export const MAX_BATCH_JOBS = 32;

export function createBatchInputs(input) {
  validateKeys(input, ["repository", "sha", "operationId", "jobs"]);

  if (
    typeof input.repository !== "string" ||
    !repositoryPattern.test(input.repository) ||
    typeof input.sha !== "string" ||
    !shaPattern.test(input.sha) ||
    typeof input.operationId !== "string" ||
    !identityPattern.test(input.operationId) ||
    !Array.isArray(input.jobs) ||
    input.jobs.length < 1 ||
    input.jobs.length > MAX_BATCH_JOBS
  ) {
    throw new Error("Invalid batch input");
  }

  const names = new Set();

  return input.jobs.map((job) => {
    validateKeys(job, ["name", "task", "args"]);

    if (
      typeof job.name !== "string" ||
      !identityPattern.test(job.name) ||
      names.has(job.name) ||
      typeof job.task !== "string" ||
      !identityPattern.test(job.task) ||
      (job.args !== undefined &&
        (!Array.isArray(job.args) ||
          job.args.length > 64 ||
          job.args.some(
            (arg) =>
              typeof arg !== "string" ||
              arg.length > 4096 ||
              arg.includes("\0"),
          )))
    ) {
      throw new Error("Invalid batch job");
    }

    names.add(job.name);

    return {
      name: job.name,
      input: {
        repository: input.repository,
        sha: input.sha,
        task: job.task,
        ...(job.args === undefined ? {} : { args: [...job.args] }),
        idempotencyKey: hash([
          "orb-runner-batch-v1",
          input.repository.toLowerCase(),
          input.operationId,
          job.name,
        ]),
      },
    };
  });
}

export function submitExecutionBatch(queue, input) {
  const jobs = createBatchInputs(input);

  if (typeof queue.submitBatch === "function") {
    return queue.submitBatch(input, jobs);
  }

  const ids = queue.enqueueBatch(jobs.map((job) => job.input));

  return {
    operationId: input.operationId,
    repository: input.repository,
    sha: input.sha,
    jobs: jobs.map((job, index) => ({
      name: job.name,
      task: job.input.task,
      id: ids[index],
    })),
  };
}
