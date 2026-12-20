import assert from "node:assert/strict";
import { test } from "node:test";
import {
  collectRecoveryEvidence,
  parseContainerNames,
  parseServiceProperties,
} from "../src/recovery-inspector.mjs";
import { assertRecoverySafe } from "../src/recovery-guard.mjs";

const inactive = "ActiveState=inactive\nMainPID=0\nControlPID=0\n";

test("service inspection parses explicit process identities", () => {
  assert.deepEqual(parseServiceProperties(inactive), {
    serviceState: "inactive",
    mainPid: 0,
    controlPid: 0,
  });
});

test("service inspection rejects missing or malformed PIDs", () => {
  for (const value of [
    "",
    "MainPID=\nControlPID=0",
    "MainPID=-1\nControlPID=0",
    "MainPID=0\nMainPID=1\nControlPID=0",
    "MainPID=NaN\nControlPID=0",
  ]) {
    assert.throws(() => parseServiceProperties(value));
  }
});

test("container inspection includes all executor names", () => {
  assert.deepEqual(
    parseContainerNames("buildx_buildkit_orb-restricted0\norb-run-abc\n"),
    ["orb-run-abc"],
  );
});

test("container inspection rejects malformed inventory", () => {
  assert.throws(() => parseContainerNames(undefined));
  assert.throws(() => parseContainerNames("unexpected output!"));
});

test("collected evidence integrates with recovery guard", () => {
  const evidence = collectRecoveryEvidence({
    serviceOutput: inactive,
    containerOutput: "buildx_buildkit_orb-restricted0\n",
    buildOutput: "",
    admission: { draining: 1 },
  });

  assert.doesNotThrow(() => assertRecoverySafe(evidence));
});

test("collected evidence blocks active BuildKit operations", () => {
  const evidence = collectRecoveryEvidence({
    serviceOutput: inactive,
    containerOutput: "",
    buildOutput: JSON.stringify({ status: "Running" }),
    admission: { draining: 1 },
  });

  assert.throws(() => assertRecoverySafe(evidence));
});
