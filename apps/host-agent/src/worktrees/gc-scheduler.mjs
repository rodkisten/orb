import { runStorageGuardian } from './storage-guardian.mjs';
import { storagePolicyFromEnv } from './storage-policy.mjs';
import { gcPolicyFromEnv } from './gc-policy.mjs';

/** Default to observation; destructive collection requires explicit opt-in. */
export function startGcScheduler({
  engine,
  inspectExternal,
  env = process.env,
  log = console.info,
}) {
  const mode = env.ORB_WORKTREE_GC_MODE ?? 'plan';
  const minutes = Number(env.ORB_WORKTREE_GC_INTERVAL_MINUTES ?? 15);
  if (
    !['off', 'plan', 'apply'].includes(mode) ||
    !Number.isSafeInteger(minutes) ||
    minutes < 1 ||
    minutes > 1440
  )
    throw new Error('Invalid worktree GC configuration');
  const policy = gcPolicyFromEnv(env);
  const guardianPolicy = storagePolicyFromEnv(env);
  const guardianMode = env.ORB_STORAGE_MODE ?? 'off';

  if (!['off', 'plan', 'apply'].includes(guardianMode)) {
    throw new Error('INVALID_STORAGE_GUARDIAN_MODE');
  }

  if (guardianMode !== 'off' && mode === 'apply') {
    throw new Error('CONFLICTING_GC_SCHEDULERS');
  }
  let stopped = false;
  let timer;
  let active;
  const tick = () => {
    if (stopped || (mode === 'off' && guardianMode === 'off')) return;
    active = Promise.resolve()
      .then(async () => {
        if (guardianMode !== 'off') {
          const result = await runStorageGuardian({
            engine,
            inspectExternal,
            mode: guardianMode,
            policy: guardianPolicy,
          });

          log(
            JSON.stringify({
              component: 'orb.storage',
              event: 'guardian',
              mode: guardianMode,
              inspected: result.inspected,
              protectedRecent: result.protectedRecent,
              pressure: result.pressure,
              pressureBefore: result.pressureBefore,
              pressureAfter: result.pressureAfter,
              recoveredBytes: result.recoveredBytes,
              evictedDirectories: result.dependencies.reduce(
                (total, item) => total + item.removed.length,
                0,
              ),
              removedWorktrees: result.gc.results.filter((item) => item.removed).length,
            }),
          );

          return;
        }

        const options = { inspectExternal, policy };
        const result =
          mode === 'apply'
            ? await engine.gcApply(options)
            : { plan: await engine.gcPlan(options), results: [] };
        log(
          JSON.stringify({
            component: 'orb.worktrees',
            event: 'gc',
            mode,
            inspected: result.plan.length,
            eligible: result.plan.filter((item) => item.eligible).length,
            removed: result.results.filter((item) => item.removed).length,
          }),
        );
      })
      .catch(() => log(JSON.stringify({ component: 'orb.worktrees', event: 'gc_failed', mode })))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(
            tick,
            guardianMode === 'off' ? minutes * 60000 : guardianPolicy.intervalMs,
          );
      });
  };
  tick();
  return {
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await active;
    },
  };
}
