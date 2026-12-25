import { guardianGcPolicy, recentSessionIds, storagePolicy } from './storage-policy.mjs';

export async function runStorageGuardian({
  engine,
  inspectExternal,
  mode = 'plan',
  policy = storagePolicy,
}) {
  if (!['plan', 'apply'].includes(mode)) {
    throw new Error('INVALID_STORAGE_GUARDIAN_MODE');
  }

  const sessions = engine.storageSessions();
  const recent = recentSessionIds(sessions, policy.keepRecent);
  const usage = await engine.storageUsage();

  const candidates = sessions.filter((session) => !recent.has(session.id));

  const dependencies = [];

  for (const session of candidates) {
    try {
      const result = await engine.storageEvict(session.id, {
        inspectExternal,
        policy,
        apply: mode === 'apply',
      });

      dependencies.push(result);
    } catch {
      dependencies.push({
        id: session.id,
        eligible: false,
        reasons: ['protected-or-unavailable'],
        removed: [],
      });
    }
  }

  const guardedInspector = async (session) => {
    const protectedIds = recentSessionIds(engine.storageSessions(), policy.keepRecent);

    if (protectedIds.has(session.id)) {
      return { busy: true };
    }

    return inspectExternal?.(session);
  };

  const options = {
    inspectExternal: guardedInspector,
    policy: guardianGcPolicy(policy),
  };

  const gc =
    mode === 'apply'
      ? await engine.gcApply(options)
      : {
          plan: await engine.gcPlan(options),
          results: [],
        };

  const after = await engine.storageUsage();

  return {
    mode,
    inspected: sessions.length,
    protectedRecent: recent.size,
    pressure: usage.pressurePercent >= policy.diskPressurePercent,
    pressureBefore: usage.pressurePercent,
    pressureAfter: after.pressurePercent,
    recoveredBytes: Math.max(0, after.availableBytes - usage.availableBytes),
    dependencies,
    gc,
  };
}
