export const defaultGcPolicy = Object.freeze({
  idleMs: 24 * 60 * 60 * 1000,
  mergedMs: 60 * 60 * 1000,
});

/** Classify only positively verified, inactive sessions as eligible. */
export function classifyWorktree(
  session,
  evidence,
  now = Date.now(),
  policy = defaultGcPolicy,
) {
  const reasons = [];
  if (session.state !== "ready") reasons.push("state");
  if (evidence.busy !== false) reasons.push("busy-or-unknown");
  if (evidence.pinned !== false) reasons.push("pin-or-unknown");
  if (evidence.dirty !== false) reasons.push("dirty-or-unknown");
  if (evidence.ignored !== false) reasons.push("ignored-or-unknown");
  if (evidence.unpublished !== false) reasons.push("unpublished-or-unknown");
  if (evidence.openPr !== false) reasons.push("pr-or-unknown");
  if (evidence.registered !== true) reasons.push("registry-unverified");
  const ttl = evidence.merged === true ? policy.mergedMs : policy.idleMs;
  if (
    !Number.isFinite(session.updated_at) ||
    !Number.isFinite(ttl) ||
    ttl < 0 ||
    now - session.updated_at < ttl
  )
    reasons.push("retention");
  return { id: session.id, eligible: reasons.length === 0, reasons };
}

/** Parse retention settings without accepting invalid or negative durations. */
export function gcPolicyFromEnv(env = process.env) {
  const read = (key, fallback) => {
    if (env[key] === undefined) return fallback;
    if (!/^\d+$/.test(env[key])) throw new Error("INVALID_GC_RETENTION");
    const value = Number(env[key]) * 60_000;
    if (!Number.isSafeInteger(value) || value < 60_000)
      throw new Error("INVALID_GC_RETENTION");
    return value;
  };
  return Object.freeze({
    idleMs: read("ORB_WORKTREE_GC_IDLE_MINUTES", defaultGcPolicy.idleMs),
    mergedMs: read("ORB_WORKTREE_GC_MERGED_MINUTES", defaultGcPolicy.mergedMs),
  });
}
