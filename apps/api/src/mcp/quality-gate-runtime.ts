import { planQualityGate, type QualityGateTask } from './quality-gate';
import { isFormatPath, validateFormatPayload, type FormatChange } from './quality-gate-format';
import { verifyFormatChanges } from './quality-gate-scope';
import { EfficiencyCache } from '../../../../core/efficiency/cache.ts';

type GitApi = <T>(path: string, method?: string, body?: unknown) => Promise<T>;
type RunnerConfig = {
  ORB_RUNNER_URL?: string;
  ORB_RUNNER_TOKEN?: string;
  ORB_RUNNER_ACCESS_ID?: string;
  ORB_RUNNER_ACCESS_SECRET?: string;
};
type Job = {
  name: string;
  task: QualityGateTask | 'format-diff' | 'format-diff-oxfmt' | 'format-diff-prettier';
  id: string;
};
type Row = { digest: string; commit_sha: string; jobs_json: string };
type Status = {
  id?: string;
  repository?: string;
  sha?: string;
  task?: string;
  state?: string;
  result?: {
    status?: string;
    exitCode?: number;
    cleanupConfirmed?: boolean;
    reason?: string;
    formatPayload?: string;
  };
};
export type GateResult = {
  state: 'unconfigured' | 'skipped' | 'pending' | 'passed' | 'failed';
  checks: Array<{
    name: string;
    task: QualityGateTask;
    id?: string;
    state?: string;
    exitCode?: number;
    cleanupConfirmed?: boolean;
  }>;
  skipped: string[];
};

function fail(code: string): never {
  throw new Error('ORB_QUALITY_GATE_' + code);
}

export async function readCandidateConfig(api: GitApi, sha: string): Promise<string | null> {
  const commit = await api<{ tree: { sha: string } }>('/git/commits/' + sha);
  const result = await api<{
    tree: Array<{
      path: string;
      type: string;
      mode: string;
      sha: string;
      size?: number;
    }>;
    truncated?: boolean;
  }>('/git/trees/' + commit.tree.sha);
  if (result.truncated || !Array.isArray(result.tree)) fail('TREE_INCOMPLETE');
  const entry = result.tree.find((item) => item.path === '.orb.yml');
  if (!entry) return null;
  if (entry.type !== 'blob' || entry.mode !== '100644' || !entry.sha || (entry.size ?? 0) > 65536)
    fail('CONFIG_INVALID_BLOB');
  const blob = await api<{ encoding: string; content: string; size: number }>(
    '/git/blobs/' + entry.sha,
  );
  if (blob.encoding !== 'base64' || blob.size > 65536) fail('CONFIG_INVALID_BLOB');
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
      Uint8Array.from(atob(blob.content.replace(/\s/g, '')), (c) => c.charCodeAt(0)),
    );
  } catch {
    return fail('CONFIG_INVALID_ENCODING');
  }
}

/**
 * Cross-call memo for the `.orb.yml` policy resolved from a commit.
 *
 * The value is a pure function of `(repository, sha)`: commits are immutable and
 * a tree entry's blob cannot change for a given SHA. Caching it removes the
 * repeated commit → tree → search → decode walk the format and quality gates
 * perform for the same candidate and for its parent. Validation still runs on
 * every read — only the successful resolution is reused — and a rejected
 * configuration is never cached because it throws.
 */
const policyCache = new EfficiencyCache<string | null>();

/**
 * A memo lives only as long as one operation's gate sequence: commits are
 * immutable, but tests and long-lived isolates must not inherit an entry from a
 * previous scenario, so entries expire and can be cleared explicitly.
 */
const POLICY_TTL_MS = 5_000;

/** Injectable clock-free key: the repository isolates two repos sharing a SHA. */
function policyKey(repository: string, sha: string): string {
  return repository.toLowerCase() + ':' + sha;
}

/**
 * Resolve and cache the `.orb.yml` policy for `sha` in `repository`.
 *
 * `repository` must identify the Git origin of `api`: the same commit SHA in a
 * different repository has different content, so the key includes it.
 */
export async function readCandidatePolicy(
  api: GitApi,
  repository: string,
  sha: string,
): Promise<string | null> {
  const key = policyKey(repository, sha);
  const cached = policyCache.get(key);
  if (cached !== undefined) return cached;
  const policy = await readCandidateConfig(api, sha);
  policyCache.set(key, policy, POLICY_TTL_MS);
  return policy;
}

/** Drop a memoized policy (used after a candidate is replaced). */
export function invalidateCandidatePolicy(repository: string, sha: string): void {
  policyCache.delete(policyKey(repository, sha));
}

/** Drop every memoized policy. Used by tests and by journal recovery. */
export function clearCandidatePolicyCache(): void {
  policyCache.clear();
}

async function callRunner(
  config: RunnerConfig,
  path: string,
  body?: {
    repository: string;
    sha: string;
    task: QualityGateTask | 'format-diff' | 'format-diff-oxfmt' | 'format-diff-prettier';
    idempotencyKey: string;
  },
): Promise<unknown> {
  let url: URL;
  try {
    url = new URL(config.ORB_RUNNER_URL ?? '');
  } catch {
    return fail('RUNNER_UNAVAILABLE');
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !config.ORB_RUNNER_TOKEN ||
    config.ORB_RUNNER_TOKEN.length < 32 ||
    Boolean(config.ORB_RUNNER_ACCESS_ID) !== Boolean(config.ORB_RUNNER_ACCESS_SECRET)
  )
    fail('RUNNER_UNAVAILABLE');
  const headers = new Headers({
    Authorization: 'Bearer ' + config.ORB_RUNNER_TOKEN,
    'Content-Type': 'application/json',
  });
  if (config.ORB_RUNNER_ACCESS_ID && config.ORB_RUNNER_ACCESS_SECRET) {
    headers.set('CF-Access-Client-Id', config.ORB_RUNNER_ACCESS_ID);
    headers.set('CF-Access-Client-Secret', config.ORB_RUNNER_ACCESS_SECRET);
  }
  let response: Response;
  try {
    response = await fetch(new URL(path, url).toString(), {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    return fail('RUNNER_UNAVAILABLE');
  }
  if (!response.ok) fail('RUNNER_UNAVAILABLE');
  try {
    return await response.json();
  } catch {
    return fail('RUNNER_INVALID_RESPONSE');
  }
}

// A separate endpoint fails closed on older Runners instead of silently
// enqueueing duplicate work. Include the full immutable operation identity.
async function submitGateJob(
  runner: RunnerConfig,
  repository: string,
  sha: string,
  task: Job['task'],
  name: string,
  operationKey: string,
  digest: string,
): Promise<{ id?: string }> {
  const identity = JSON.stringify([
    'orb-quality-gate-v1',
    repository.toLowerCase(),
    sha,
    task,
    name,
    operationKey,
    digest,
  ]);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  const idempotencyKey = Array.from(new Uint8Array(hash), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  return (await callRunner(runner, '/jobs/idempotent', {
    repository,
    sha,
    task,
    idempotencyKey,
  })) as { id?: string };
}

export type FormatGateResult = {
  state: 'skipped' | 'pending' | 'failed' | 'passed' | 'changes';
  jobId?: string;
  changes: FormatChange[];
};

/**
 * Format checks run before typechecking. The Runner's trusted script returns
 * only edits inside the candidate-parent diff, never whole-file replacements
 * beyond that diff. A separate immutable candidate must be created for fixes.
 */
export async function candidateFormatGate(input: {
  api: GitApi;
  runner: RunnerConfig;
  db?: D1Database;
  operationKey?: string;
  digest?: string;
  repository: string;
  sha: string;
  authorizedPaths: string[];
  parentSha: string;
  renameTargets?: readonly string[];
  pollBudgetMs?: number;
}): Promise<FormatGateResult> {
  const policy = await readCandidatePolicy(input.api, input.repository, input.sha);
  if (input.parentSha !== input.sha) {
    const previous = await readCandidatePolicy(input.api, input.repository, input.parentSha);
    if (previous !== null && previous !== policy) fail('POLICY_CHANGE_REQUIRES_ADMIN');
  }
  if (policy === null) return { state: 'skipped', changes: [] };
  // Validate config even when the formatter is the only selected task.
  const plan = planQualityGate(policy, input.authorizedPaths);
  if (!plan.formatter) return { state: 'skipped', changes: [] };
  const formatTask =
    plan.formatter === 'oxfmt-diff'
      ? 'format-diff-oxfmt'
      : plan.formatter === 'prettier-only-diff'
        ? 'format-diff-prettier'
        : 'format-diff';
  const allowed = input.authorizedPaths.filter(
    (path) => isFormatPath(path) && !input.renameTargets?.includes(path),
  );
  if (!allowed.length) return { state: 'skipped', changes: [] };
  if (!input.db || !input.operationKey || !input.digest) fail('OPERATION_ID_REQUIRED');
  const key = input.operationKey + ':format:' + input.sha;
  const db = input.db;
  let row = await db
    .prepare('SELECT digest,commit_sha,jobs_json FROM commit_quality_gate WHERE operation_key=?')
    .bind(key)
    .first<Row>();
  if (!row) {
    const queued = await submitGateJob(
      input.runner,
      input.repository,
      input.sha,
      formatTask,
      'format',
      key,
      input.digest,
    );
    if (!queued || typeof queued.id !== 'string' || !/^[a-f0-9-]{36}$/.test(queued.id))
      fail('RUNNER_INVALID_RESPONSE');
    await db
      .prepare(
        'INSERT OR IGNORE INTO commit_quality_gate(operation_key,digest,commit_sha,jobs_json,updated_at) VALUES(?,?,?,?,?)',
      )
      .bind(
        key,
        input.digest,
        input.sha,
        JSON.stringify([{ name: 'format', task: formatTask, id: queued.id }]),
        Date.now(),
      )
      .run();
    row = await db
      .prepare('SELECT digest,commit_sha,jobs_json FROM commit_quality_gate WHERE operation_key=?')
      .bind(key)
      .first<Row>();
  }
  if (!row || row.digest !== input.digest || row.commit_sha !== input.sha) fail('STALE_PROOF');
  let jobs: Job[];
  try {
    jobs = JSON.parse(row.jobs_json) as Job[];
  } catch {
    return fail('PROOF_MISMATCH');
  }
  if (
    jobs.length !== 1 ||
    jobs[0]?.task !== formatTask ||
    jobs[0]?.name !== 'format' ||
    !/^[a-f0-9-]{36}$/.test(jobs[0]?.id ?? '')
  )
    fail('PROOF_MISMATCH');
  const jobId = jobs[0]!.id;
  const deadline = Date.now() + (input.pollBudgetMs ?? 0);
  let status: Status;
  do {
    status = (await callRunner(input.runner, '/jobs/' + jobId)) as Status;
    if (
      status.id !== jobId ||
      status.repository?.toLowerCase() !== input.repository.toLowerCase() ||
      status.sha !== input.sha ||
      status.task !== formatTask
    )
      fail('PROOF_MISMATCH');
    if (status.state !== 'queued' && status.state !== 'running') break;
    if (Date.now() + 1000 >= deadline) return { state: 'pending', jobId, changes: [] };
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
  } while (true);
  if (
    status.state !== 'succeeded' ||
    status.result?.status !== 'succeeded' ||
    status.result.exitCode !== 0 ||
    status.result.cleanupConfirmed !== true ||
    typeof status.result.formatPayload !== 'string'
  )
    return { state: 'failed', jobId, changes: [] };
  const changes = validateFormatPayload(status.result.formatPayload, allowed);
  try {
    await verifyFormatChanges(input.api, input.parentSha, input.sha, changes);
  } catch (error) {
    // Discard the entire optional formatting result; never apply out-of-scope edits.
    // The original immutable candidate still requires the normal quality checks.
    if (error instanceof Error && error.message === 'ORB_QUALITY_GATE_FORMAT_OUTSIDE_DIFF') {
      console.warn('ORB_QUALITY_GATE_FORMAT_OUTSIDE_DIFF: discarded formatter changes', {
        repository: input.repository,
        sha: input.sha,
        jobId,
      });
      return { state: 'skipped', jobId, changes: [] };
    }
    throw error;
  }
  return { state: changes.length ? 'changes' : 'passed', jobId, changes };
}

export function verifyGateProof(
  jobs: readonly Job[],
  results: readonly Status[],
  repository: string,
  sha: string,
): GateResult['state'] {
  if (!jobs.length || jobs.length !== results.length) fail('PROOF_MISMATCH');
  let pending = false,
    failed = false;
  for (let i = 0; i < jobs.length; i++) {
    const expected = jobs[i],
      actual = results[i];
    if (
      !expected ||
      !actual ||
      actual.id !== expected.id ||
      actual.repository?.toLowerCase() !== repository.toLowerCase() ||
      actual.sha !== sha ||
      actual.task !== expected.task
    )
      fail('PROOF_MISMATCH');
    if (actual.state === 'queued' || actual.state === 'running') pending = true;
    else if (
      actual.state === 'succeeded' &&
      actual.result?.status === 'succeeded' &&
      actual.result.exitCode === 0 &&
      actual.result.cleanupConfirmed === true
    ) {
      /* Verified. */
    } else failed = true;
  }
  return failed ? 'failed' : pending ? 'pending' : 'passed';
}

/**
 * Bind isolated checks to the exact (possibly unpublished) candidate commit.
 * Any missing configuration, journal, Runner, or proof blocks publication.
 */
export async function candidateQualityGate(input: {
  api: GitApi;
  runner: RunnerConfig;
  db?: D1Database;
  operationKey?: string;
  digest?: string;
  repository: string;
  sha: string;
  changedPaths: string[];
  parentSha?: string;
  pollBudgetMs?: number;
}): Promise<GateResult> {
  const source = await readCandidatePolicy(input.api, input.repository, input.sha);
  if (input.parentSha && input.parentSha !== input.sha) {
    const previous = await readCandidatePolicy(input.api, input.repository, input.parentSha);
    if (previous !== null && previous !== source) fail('POLICY_CHANGE_REQUIRES_ADMIN');
  }
  const plan = planQualityGate(source, input.changedPaths);
  if (!plan.configured) return { state: 'unconfigured', checks: [], skipped: [] };
  if (!plan.checks.length) return { state: 'skipped', checks: [], skipped: plan.skipped };
  if (!input.db || !input.operationKey || !input.digest) fail('OPERATION_ID_REQUIRED');
  const db = input.db,
    key = input.operationKey + ':checks:' + input.sha,
    digest = input.digest;
  let row = await db
    .prepare('SELECT digest,commit_sha,jobs_json FROM commit_quality_gate WHERE operation_key=?')
    .bind(key)
    .first<Row>();
  if (!row) {
    const jobs: Job[] = [];
    for (const check of plan.checks) {
      const response = await submitGateJob(
        input.runner,
        input.repository,
        input.sha,
        check.task,
        check.name,
        key,
        digest,
      );
      if (!response || typeof response.id !== 'string' || !/^[a-f0-9-]{36}$/.test(response.id))
        fail('RUNNER_INVALID_RESPONSE');
      jobs.push({ name: check.name, task: check.task, id: response.id });
    }
    await db
      .prepare(
        'INSERT OR IGNORE INTO commit_quality_gate(operation_key,digest,commit_sha,jobs_json,updated_at) VALUES(?,?,?,?,?)',
      )
      .bind(key, digest, input.sha, JSON.stringify(jobs), Date.now())
      .run();
    row = await db
      .prepare('SELECT digest,commit_sha,jobs_json FROM commit_quality_gate WHERE operation_key=?')
      .bind(key)
      .first<Row>();
  }
  if (!row || row.digest !== digest || row.commit_sha !== input.sha) fail('STALE_PROOF');
  let jobs: Job[];
  try {
    const value: unknown = JSON.parse(row.jobs_json);
    if (!Array.isArray(value)) fail('PROOF_MISMATCH');
    jobs = value as Job[];
  } catch {
    return fail('PROOF_MISMATCH');
  }
  if (
    jobs.length !== plan.checks.length ||
    jobs.some(
      (job, i) =>
        !job ||
        job.name !== plan.checks[i]?.name ||
        job.task !== plan.checks[i]?.task ||
        typeof job.id !== 'string' ||
        !/^[a-f0-9-]{36}$/.test(job.id),
    )
  )
    fail('PROOF_MISMATCH');
  const readStatuses = async () =>
    Promise.all(
      jobs.map(async (job) => (await callRunner(input.runner, '/jobs/' + job.id)) as Status),
    );
  let statuses = await readStatuses();
  let state = verifyGateProof(jobs, statuses, input.repository, input.sha);
  // Bounded polling avoids holding a Worker request for a full image build.
  // Longer jobs remain durable and can be resumed with the same operation ID.
  const deadline = Date.now() + (input.pollBudgetMs ?? 0);
  while (state === 'pending' && Date.now() + 1000 < deadline) {
    await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    statuses = await readStatuses();
    state = verifyGateProof(jobs, statuses, input.repository, input.sha);
  }
  return {
    state,
    skipped: plan.skipped,
    checks: jobs.map((job, i) => ({
      name: job.name,
      task: plan.checks[i]!.task,
      id: job.id,
      state: statuses[i]?.state,
      exitCode: statuses[i]?.result?.exitCode,
      cleanupConfirmed: statuses[i]?.result?.cleanupConfirmed,
    })),
  };
}
