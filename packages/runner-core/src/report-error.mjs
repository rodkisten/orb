import { randomUUID } from 'node:crypto';

const pending = new Set();
let windowStart = Date.now();
let emitted = 0;
const safe = (value, pattern) =>
  typeof value === 'string' && pattern.test(value) ? value : undefined;

export function reportRunnerError(
  job,
  code,
  { dsn = process.env.RUSTRAK_RUNNER_DSN || process.env.RUSTRAK_DSN, send = fetch } = {},
) {
  if (!dsn || pending.size >= 8) return;
  try {
    const url = new URL(dsn);
    if (
      url.origin !== 'https://errors.migos.club' ||
      !/^\/\d+$/.test(url.pathname) ||
      !/^[a-zA-Z0-9]{12,64}$/.test(url.username) ||
      url.password ||
      url.search ||
      url.hash
    )
      return;
    if (Date.now() - windowStart >= 60_000) { windowStart = Date.now(); emitted = 0; }
    if (emitted++ >= 12) return;
    const endpoint = new URL('/api' + url.pathname + '/envelope/', url.origin);
    endpoint.searchParams.set('sentry_key', url.username);
    const event_id = randomUUID().replaceAll('-', '');
    const reason = safe(code, /^[a-z_]{1,64}$/) ?? 'execution_unconfirmed';
    const task = safe(job.task, /^[a-zA-Z0-9_.:-]{1,80}$/) ?? 'unknown';
    const event = {
      event_id,
      timestamp: new Date().toISOString(),
      platform: 'node',
      level: 'error',
      environment: 'production',
      logger: 'orb-runner',
      fingerprint: ['orb-runner', reason, task],
      exception: { values: [{ type: 'RunnerError', value: reason }] },
      tags: {
        service: 'orb-runner',
        code: reason,
        task,
        repository: safe(job.repository, /^[\w.-]+\/[\w.-]+$/),
        job_id: safe(job.id, /^[a-f0-9-]{36}$/i),
        sha: safe(job.sha, /^[a-f0-9]{40}$/i),
      },
    };
    const body = [
      JSON.stringify({ event_id, dsn }),
      JSON.stringify({ type: 'event' }),
      JSON.stringify(event),
      '',
    ].join('\n');
    const delivery = Promise.resolve()
      .then(() =>
        send(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
          headers: {
            'Content-Type': 'application/x-sentry-envelope',
            'User-Agent': 'Orb-Rustrak/1.0',
          },
          body,
        }),
      )
      .then(
        (response) => response.ok,
        () => false,
      )
      .finally(() => pending.delete(delivery));
    pending.add(delivery);
    return delivery;
  } catch {
    return undefined;
  }
}
