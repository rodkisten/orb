const hour = 60 * 60 * 1000;

function integer(env, key, fallback, min, max) {
  const raw = env[key];

  if (raw === undefined) return fallback;

  if (!/^\d+$/.test(raw)) {
    throw new Error(`INVALID_STORAGE_POLICY:${key}`);
  }

  const value = Number(raw);

  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`INVALID_STORAGE_POLICY:${key}`);
  }

  return value;
}

export function storagePolicyFromEnv(env = process.env) {
  return Object.freeze({
    dependencyIdleMs: integer(env, 'ORB_STORAGE_DEPENDENCY_HOURS', 6, 1, 720) * hour,
    worktreeIdleMs: integer(env, 'ORB_STORAGE_WORKTREE_HOURS', 72, 1, 8760) * hour,
    keepRecent: integer(env, 'ORB_STORAGE_KEEP_RECENT', 3, 1, 100),
    diskPressurePercent: integer(env, 'ORB_STORAGE_PRESSURE_PERCENT', 85, 50, 99),
    intervalMs: integer(env, 'ORB_STORAGE_INTERVAL_MINUTES', 30, 5, 1440) * 60000,
  });
}

export const storagePolicy = storagePolicyFromEnv();

export function recentSessionIds(sessions, keepRecent = storagePolicy.keepRecent) {
  const counts = new Map();
  const protectedIds = new Set();

  const sorted = [...sessions].sort(
    (a, b) => b.updated_at - a.updated_at || a.id.localeCompare(b.id),
  );

  for (const session of sorted) {
    if (session.state === 'discarded') continue;

    const count = counts.get(session.project) ?? 0;

    if (count < keepRecent) {
      protectedIds.add(session.id);
    }

    counts.set(session.project, count + 1);
  }

  return protectedIds;
}

function hasExpiredRetention(updatedAt, now, ttl) {
  return (
    Number.isFinite(now) &&
    Number.isFinite(updatedAt) &&
    Number.isFinite(ttl) &&
    ttl >= 0 &&
    now - updatedAt >= ttl
  );
}

export function classifyDependencyEviction(session, evidence, now, policy = storagePolicy) {
  if (arguments.length < 3) now = Date.now();
  const reasons = [];

  if (session.state !== 'ready') reasons.push('state');

  if (session.pinned !== 0 || evidence.pinned !== false) {
    reasons.push('pin-or-unknown');
  }

  if (evidence.busy !== false) {
    reasons.push('busy-or-unknown');
  }

  if (evidence.recent !== false) {
    reasons.push('recent-or-unknown');
  }

  if (evidence.dirty !== false) {
    reasons.push('dirty-or-unknown');
  }

  if (evidence.unpublished !== false) {
    reasons.push('unpublished-or-unknown');
  }

  if (evidence.registered !== true) {
    reasons.push('registry-unverified');
  }

  if (!hasExpiredRetention(session.updated_at, now, policy.dependencyIdleMs)) {
    reasons.push('retention');
  }

  return {
    id: session.id,
    eligible: reasons.length === 0,
    reasons,
  };
}

export function guardianGcPolicy(policy = storagePolicy) {
  return Object.freeze({
    idleMs: policy.worktreeIdleMs,
    mergedMs: policy.worktreeIdleMs,
  });
}
