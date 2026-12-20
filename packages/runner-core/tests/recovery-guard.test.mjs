import test from "node:test";
import assert from "node:assert/strict";
import {
  assertRecoverySafe,
  parseBuildHistory,
} from "../src/recovery-guard.mjs";

const completed = {
  status: "Completed",
  completed_at: "2026-12-09T12:30:00Z",
};

const safe = {
  serviceState: "inactive",
  mainPid: 0,
  controlPid: 0,
  draining: 1,
  containers: [],
  builds: [completed],
};

test("recovery guard accepts verified terminal state", () => {
  assert.doesNotThrow(() => assertRecoverySafe(safe));
});

test("recovery guard rejects unsafe service state", () => {
  for (const serviceState of [
    "active",
    "activating",
    "deactivating",
    "failed",
    undefined,
  ]) {
    assert.throws(() => assertRecoverySafe({ ...safe, serviceState }));
  }
});

test("recovery guard rejects remaining processes", () => {
  for (const patch of [
    { mainPid: 123 },
    { controlPid: 456 },
    { mainPid: undefined },
  ]) {
    assert.throws(() => assertRecoverySafe({ ...safe, ...patch }));
  }
});

test("recovery requires blocked admission", () => {
  assert.throws(() => assertRecoverySafe({ ...safe, draining: 0 }));
});

test("recovery rejects remaining containers", () => {
  for (const containers of [["orb-run-test"], undefined]) {
    assert.throws(() => assertRecoverySafe({ ...safe, containers }));
  }
});

test("recovery rejects nonterminal or unknown builds", () => {
  for (const status of ["Running", "Pending", "Unknown", undefined]) {
    assert.throws(() =>
      assertRecoverySafe({
        ...safe,
        builds: [{ ...completed, status }],
      }),
    );
  }
});

test("recovery requires confirmed completion timestamps", () => {
  for (const completed_at of [null, undefined, "", "invalid"]) {
    assert.throws(() =>
      assertRecoverySafe({
        ...safe,
        builds: [{ ...completed, completed_at }],
      }),
    );
  }
});

test("terminal build errors do not block recovery", () => {
  assert.doesNotThrow(() =>
    assertRecoverySafe({
      ...safe,
      builds: [{ ...completed, status: "Error" }],
    }),
  );
});

test("BuildKit history parser handles JSON lines", () => {
  const output = JSON.stringify(completed) + "\n";
  assert.deepEqual(parseBuildHistory(output), [completed]);
  assert.deepEqual(parseBuildHistory(""), []);
  assert.throws(() => parseBuildHistory("invalid JSON"));
});

test("missing history never authorizes recovery", () => {
  assert.throws(() => assertRecoverySafe({ ...safe, builds: undefined }));
});
