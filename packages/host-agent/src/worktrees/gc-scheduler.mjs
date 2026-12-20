import { gcPolicyFromEnv } from "./gc-policy.mjs";

/** Default to observation; destructive collection requires explicit opt-in. */
export function startGcScheduler({
  engine,
  inspectExternal,
  env = process.env,
  log = console.info,
}) {
  const mode = env.ORB_WORKTREE_GC_MODE ?? "plan";
  const minutes = Number(env.ORB_WORKTREE_GC_INTERVAL_MINUTES ?? 15);
  if (
    !["off", "plan", "apply"].includes(mode) ||
    !Number.isSafeInteger(minutes) ||
    minutes < 1 ||
    minutes > 1440
  )
    throw new Error("Invalid worktree GC configuration");
  const policy = gcPolicyFromEnv(env);
  let stopped = false;
  let timer;
  let active;
  const tick = () => {
    if (stopped || mode === "off") return;
    active = Promise.resolve()
      .then(async () => {
        const options = { inspectExternal, policy };
        const result =
          mode === "apply"
            ? await engine.gcApply(options)
            : { plan: await engine.gcPlan(options), results: [] };
        log(
          JSON.stringify({
            component: "orb.worktrees",
            event: "gc",
            mode,
            inspected: result.plan.length,
            eligible: result.plan.filter((item) => item.eligible).length,
            removed: result.results.filter((item) => item.removed).length,
          }),
        );
      })
      .catch(() =>
        log(
          JSON.stringify({
            component: "orb.worktrees",
            event: "gc_failed",
            mode,
          }),
        ),
      )
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, minutes * 60000);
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
