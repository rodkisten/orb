import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyWorktree,
  gcPolicyFromEnv,
} from "../src/worktrees/gc-policy.mjs";

const now = 100000000;
const session = { id: "session", state: "ready", updated_at: 0 };
const evidence = {
  busy: false,
  pinned: false,
  dirty: false,
  ignored: false,
  unpublished: false,
  openPr: false,
  registered: true,
};

test("eligible only with complete positive evidence", () => {
  assert.equal(classifyWorktree(session, evidence, now).eligible, true);
  for (const key of Object.keys(evidence)) {
    assert.equal(
      classifyWorktree(session, { ...evidence, [key]: undefined }, now)
        .eligible,
      false,
      key,
    );
    assert.equal(
      classifyWorktree(session, { ...evidence, [key]: !evidence[key] }, now)
        .eligible,
      false,
      key,
    );
  }
});

test("retention and state protect sessions", () => {
  assert.equal(
    classifyWorktree({ ...session, updated_at: now }, evidence, now).eligible,
    false,
  );
  assert.equal(
    classifyWorktree({ ...session, state: "recovery_required" }, evidence, now)
      .eligible,
    false,
  );
  assert.equal(
    classifyWorktree(
      { ...session, updated_at: now - 3600000 },
      { ...evidence, merged: true },
      now,
    ).eligible,
    true,
  );
});

test("retention configuration rejects invalid durations", () => {
  assert.equal(
    gcPolicyFromEnv({ ORB_WORKTREE_GC_IDLE_MINUTES: "120" }).idleMs,
    7200000,
  );
  for (const value of ["0", "-1", "NaN", "1.5", "99999999999999999999"]) {
    assert.throws(() =>
      gcPolicyFromEnv({ ORB_WORKTREE_GC_IDLE_MINUTES: value }),
    );
  }
});
