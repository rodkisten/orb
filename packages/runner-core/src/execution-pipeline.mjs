import { createHash } from 'node:crypto';
import { createBatchInputs } from './execution-batch.mjs';

export function createPipelinePlan(input) {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    Object.keys(input).some(
      (key) => !['repository', 'sha', 'operationId', 'jobs', 'failFast'].includes(key),
    ) ||
    !Array.isArray(input.jobs) ||
    (input.failFast !== undefined && typeof input.failFast !== 'boolean')
  ) {
    throw new Error('Invalid pipeline input');
  }

  const dependencies = new Map();

  const jobs = input.jobs.map((job) => {
    if (!job || typeof job !== 'object' || Array.isArray(job)) {
      throw new Error('Invalid pipeline job');
    }

    const { dependsOn = [], ...execution } = job;

    if (
      !Array.isArray(dependsOn) ||
      dependsOn.length > 32 ||
      dependsOn.some((value) => typeof value !== 'string') ||
      new Set(dependsOn).size !== dependsOn.length
    ) {
      throw new Error('Invalid pipeline dependencies');
    }

    dependencies.set(execution.name, [...dependsOn].sort());

    return execution;
  });

  const entries = createBatchInputs({
    repository: input.repository,
    sha: input.sha,
    operationId: input.operationId,
    jobs,
  });

  const names = new Set(entries.map((entry) => entry.name));

  for (const [name, parents] of dependencies) {
    for (const parent of parents) {
      if (!names.has(parent) || parent === name) {
        throw new Error('Invalid pipeline dependencies');
      }
    }
  }

  const visited = new Set();
  const visiting = new Set();
  const ordered = [];

  function visit(name) {
    if (visited.has(name)) return;

    if (visiting.has(name)) {
      throw new Error('Pipeline dependency cycle');
    }

    visiting.add(name);

    for (const parent of dependencies.get(name)) {
      visit(parent);
    }

    visiting.delete(name);
    visited.add(name);
    ordered.push(name);
  }

  for (const name of [...names].sort()) {
    visit(name);
  }

  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  const plan = {
    repository: input.repository,
    operationId: input.operationId,
    sha: input.sha,
    failFast: input.failFast ?? true,
    jobs: ordered.map((name) => ({
      ...byName.get(name),
      input: {
        ...byName.get(name).input,
        idempotencyKey: createHash('sha256')
          .update(
            JSON.stringify([
              'orb-runner-pipeline-v1',
              input.repository.toLowerCase(),
              input.operationId,
              name,
            ]),
          )
          .digest('hex'),
      },
      dependsOn: dependencies.get(name),
    })),
  };

  const digest = createHash('sha256').update(JSON.stringify(plan)).digest('hex');

  return { ...plan, digest };
}

export function summarizePipeline(pipeline, jobs) {
  const counts = {
    queued: 0,
    running: 0,
    succeeded: 0,
    failed: 0,
    timed_out: 0,
    canceled: 0,
  };

  for (const job of jobs) {
    if (!Object.hasOwn(counts, job.state)) {
      throw new Error('Unknown pipeline job state');
    }

    counts[job.state]++;
  }

  const total = jobs.length;

  const completed = counts.succeeded + counts.failed + counts.timed_out + counts.canceled;

  let state = 'queued';

  if (completed === total) {
    state =
      counts.succeeded === total
        ? 'succeeded'
        : counts.failed || counts.timed_out
          ? 'failed'
          : 'canceled';
  } else if (counts.running || completed) {
    state = 'running';
  }

  return {
    repository: pipeline.repository,
    operationId: pipeline.operation_id,
    sha: pipeline.sha,
    failFast: Boolean(pipeline.fail_fast),
    state,
    counts,
    total,
    completed,
    jobs,
  };
}
