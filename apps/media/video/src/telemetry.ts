import * as Sentry from '@sentry/node';
import { dataCollection, eventPolicy, releaseSha, validDsn, type TelemetryEnv } from './telemetry-policy.js';

export function initNodeTelemetry(service: string, env: TelemetryEnv) {
  const dsn = validDsn(env.RUSTRAK_DSN);
  if (!dsn) return;
  try {
    Sentry.init({
      dsn, environment: 'production', release: releaseSha(env.ORB_RELEASE_SHA),
      dataCollection, defaultIntegrations: false, tracesSampler: () => 0,
      tracePropagationTargets: [], sendClientReports: false,
      beforeSendLog: () => null, beforeSendMetric: () => null,
      beforeSend: eventPolicy(service, 'node', releaseSha(env.ORB_RELEASE_SHA)),
    });
  } catch { /* Observability is optional. */ }
}
export function captureNodeFailure(source: 'startup' | 'shutdown' | 'http_5xx' | 'render' | 'uncaught', status?: number) {
  try { Sentry.captureException(new Error(source), { tags: { source, ...(status ? { status: String(status) } : {}) } }); }
  catch { /* Preserve service behavior. */ }
}
export async function flushNodeTelemetry() {
  try { await Sentry.flush(2000); } catch { /* Best effort. */ }
}
