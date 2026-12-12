import * as Sentry from '@sentry/cloudflare';
import { dataCollection, eventPolicy, releaseSha, validDsn, type TelemetryEnv } from './policy';
export { withSentry } from '@sentry/cloudflare';
export type { TelemetryEnv } from './policy';

export function cloudflareOptions(service: string) {
  const scrub = eventPolicy(service, 'cloudflare');
  return (env: TelemetryEnv) => ({
    dsn: validDsn(env.RUSTRAK_DSN), environment: 'production', release: releaseSha(env.ORB_RELEASE_SHA),
    dataCollection, tracesSampler: () => 0, tracePropagationTargets: [], sendClientReports: false,
    beforeSendLog: () => null, beforeSendMetric: () => null,
    beforeSend: (event: Sentry.ErrorEvent) => {
      const sanitized = scrub(event);
      return sanitized && { ...sanitized, release: releaseSha(env.ORB_RELEASE_SHA) };
    },
  });
}
export function captureFailure(source: 'queue' | 'http_5xx', status?: number): void {
  try { Sentry.captureException(new Error(source), { tags: { source, ...(status ? { status: String(status) } : {}) } }); }
  catch { /* Never affect responses or queue retries. */ }
}
