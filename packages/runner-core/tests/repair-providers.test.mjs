import test from "node:test";
import assert from "node:assert/strict";
import { runRepairProviders } from "../src/repair-providers.mjs";

const context = { mode: "dry-run" };
const provider = (id, status) => ({
  id,
  kind: "deterministic",
  run: async () => ({ status }),
});

test("runs deterministic providers in order", async () => {
  const results = await runRepairProviders(
    [provider("format", "changed"), provider("ast", "unsupported")],
    context,
  );

  assert.deepEqual(
    results.map((r) => r.status),
    ["changed", "unsupported"],
  );
});

test("never invokes AI providers", async () => {
  const results = await runRepairProviders(
    [
      {
        id: "ai",
        kind: "ai",
        run: () => assert.fail("AI invoked"),
      },
    ],
    context,
  );

  assert.deepEqual(results, [{ id: "ai", status: "disabled" }]);
});

test("stops after failure", async () => {
  const results = await runRepairProviders(
    [
      provider("first", "failed"),
      {
        id: "second",
        kind: "deterministic",
        run: () => assert.fail("continued"),
      },
    ],
    context,
  );

  assert.equal(results.length, 1);
});

test("rejects apply mode", async () => {
  await assert.rejects(runRepairProviders([], { mode: "apply" }), /dry-run/);
});

test("rejects cancelled execution", async () => {
  await assert.rejects(
    runRepairProviders([provider("format", "changed")], {
      ...context,
      signal: AbortSignal.abort(),
    }),
    /cancelled/,
  );
});
