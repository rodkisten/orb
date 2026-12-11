import test from "node:test";
import assert from "node:assert/strict";
import { runRepairTransaction } from "../src/repair-transaction.mjs";

function fixture(overrides = {}) {
  let state = "original";

  return {
    read: () => state,
    change: (value) => {
      state = value;
    },
    options: {
      checkpoint: () => state,
      restore: (saved) => {
        state = saved;
      },
      fingerprint: () => state,
      validate: () => ({ accepted: true }),
      transform: () => {
        state = "changed";

        return { status: "changed" };
      },
      ...overrides,
    },
  };
}

test("accepts validated changes", async () => {
  const f = fixture();

  assert.equal((await runRepairTransaction(f.options)).status, "accepted");
  assert.equal(f.read(), "changed");
});

test("restores rejected changes", async () => {
  const f = fixture({ validate: () => ({ accepted: false }) });

  assert.equal((await runRepairTransaction(f.options)).status, "rolled_back");
  assert.equal(f.read(), "original");
});

test("restores partial changes after transformation throws", async () => {
  const f = fixture();

  f.options.transform = () => {
    f.change("partial");

    throw new Error("failure");
  };
  assert.equal((await runRepairTransaction(f.options)).status, "rolled_back");
  assert.equal(f.read(), "original");
});

test("restores changes when validation throws", async () => {
  const f = fixture({
    validate: () => {
      throw new Error("validation failure");
    },
  });

  assert.equal((await runRepairTransaction(f.options)).status, "rolled_back");
  assert.equal(f.read(), "original");
});

test("unchanged fingerprint skips validation", async () => {
  const f = fixture({
    transform: () => ({ status: "unchanged" }),
    validate: () => assert.fail("unexpected validation"),
  });

  assert.equal((await runRepairTransaction(f.options)).status, "unchanged");
});

test("failed restoration stops the pipeline", async () => {
  const f = fixture({
    validate: () => ({ accepted: false }),
    restore: () => {
      throw new Error("restore failure");
    },
  });

  await assert.rejects(runRepairTransaction(f.options), /restore failure/);
});

test("incorrect restoration stops the pipeline", async () => {
  const f = fixture({
    validate: () => ({ accepted: false }),
    restore: () => {},
  });

  await assert.rejects(
    runRepairTransaction(f.options),
    /rollback verification failed/,
  );
});
