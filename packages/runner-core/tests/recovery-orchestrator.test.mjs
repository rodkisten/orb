import assert from "node:assert/strict";
import { test } from "node:test";
import { orchestrateRecovery } from "../src/recovery-orchestrator.mjs";

function fixture(overrides = {}) {
  const events = [];

  const evidence = {
    serviceState: "inactive",
    mainPid: 0,
    controlPid: 0,
    draining: 1,
    containers: [],
    builds: [],
  };

  const lock = (name) => async (callback) => {
    events.push(`${name}:acquire`);

    try {
      return await callback();
    } finally {
      events.push(`${name}:release`);
    }
  };

  const options = {
    withAdministrativeLock: lock("admin"),
    withLifecycleLock: lock("lifecycle"),
    verifyEnvironment: async () => {
      events.push("verify");
    },
    collectEvidence: async () => {
      events.push("inspect");
      return evidence;
    },
    recover: async () => {
      events.push("recover");
      return 2;
    },
    ...overrides,
  };

  return { events, evidence, options };
}

test("recovery holds both locks throughout inspection and mutation", async () => {
  const { events, options } = fixture();

  assert.deepEqual(await orchestrateRecovery(options), {
    recovered: 2,
    admission: "draining",
    restarted: false,
  });

  assert.deepEqual(events, [
    "admin:acquire",
    "lifecycle:acquire",
    "verify",
    "inspect",
    "verify",
    "recover",
    "lifecycle:release",
    "admin:release",
  ]);
});

test("administrative lock contention prevents inspection", async () => {
  const { events, options } = fixture({
    withAdministrativeLock: async () => {
      throw new Error("Administrative lock occupied");
    },
  });

  await assert.rejects(
    orchestrateRecovery(options),
    /Administrative lock occupied/,
  );

  assert.deepEqual(events, []);
});

test("lifecycle lock contention prevents recovery", async () => {
  const { events, options } = fixture({
    withLifecycleLock: async () => {
      throw new Error("Lifecycle lock occupied");
    },
  });

  await assert.rejects(orchestrateRecovery(options), /Lifecycle lock occupied/);

  assert.deepEqual(events, ["admin:acquire", "admin:release"]);
});

test("unsafe evidence prevents mutation and releases locks", async () => {
  const { events, evidence, options } = fixture();

  evidence.serviceState = "active";

  await assert.rejects(orchestrateRecovery(options));

  assert.equal(events.includes("recover"), false);
  assert.deepEqual(events.slice(-2), ["lifecycle:release", "admin:release"]);
});

test("failed final verification prevents mutation", async () => {
  let checks = 0;

  const { events, options } = fixture({
    verifyEnvironment: async () => {
      if (++checks === 2) throw new Error("Environment changed");
    },
  });

  await assert.rejects(orchestrateRecovery(options), /Environment changed/);

  assert.equal(events.includes("recover"), false);
});

test("inspection failures never authorize recovery", async () => {
  const { events, options } = fixture({
    collectEvidence: async () => {
      throw new Error("Inspection failed");
    },
  });

  await assert.rejects(orchestrateRecovery(options), /Inspection failed/);

  assert.equal(events.includes("recover"), false);
});

test("transaction failure releases both locks", async () => {
  const { events, options } = fixture({
    recover: async () => {
      throw new Error("Transaction failed");
    },
  });

  await assert.rejects(orchestrateRecovery(options), /Transaction failed/);

  assert.deepEqual(events.slice(-2), ["lifecycle:release", "admin:release"]);
});

test("recovery accepts an idempotent zero-job result", async () => {
  const { options } = fixture({
    recover: async () => 0,
  });

  const result = await orchestrateRecovery(options);

  assert.equal(result.recovered, 0);
  assert.equal(result.admission, "draining");
  assert.equal(result.restarted, false);
});
