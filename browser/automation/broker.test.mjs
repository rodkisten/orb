import test from "node:test";
import assert from "node:assert/strict";
import { BrowserBroker } from "./broker.mjs";

test("broker requires a live lease and preserves protocol allowlist", async () => {
  const broker = new BrowserBroker({ create: async () => "session" });
  await assert.rejects(
    broker.execute("invalid", { operation: "create", params: {} }),
    /Lease required/,
  );
  const token = broker.acquire();
  assert.deepEqual(
    await broker.execute(token, { operation: "create", params: {} }),
    { result: "session" },
  );
  await assert.rejects(
    broker.execute(token, { operation: "evaluate", params: {} }),
    /Unsupported operation/,
  );
  broker.takeover();
  await assert.rejects(
    broker.execute(token, { operation: "create", params: {} }),
    /Lease required/,
  );
});
