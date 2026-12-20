import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openContractStore } from "./contract-store.mjs";

const contract = {
  operation: "HomeTimeline",
  queryId: "abc",
  endpoint: "https://x.com/graphql/abc/HomeTimeline",
  method: "GET",
  variables: ["count"],
  features: [],
};

test("persists observations across reopening", () => {
  const dir = mkdtempSync(join(tmpdir(), "prisma-store-"));
  const path = join(dir, "contracts.sqlite");

  try {
    let store = openContractStore(path);
    store.observe(contract);
    store.close();

    store = openContractStore(path);
    try {
      store.observe(contract);
      assert.equal(store.snapshot().length, 1);
      assert.equal(store.snapshot()[0].observations, 2);
      assert.equal(statSync(path).mode & 0o777, 0o600);
    } finally {
      store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("retention bounds structural versions", () => {
  const store = openContractStore(":memory:", {
    maxVersions: 2,
  });

  try {
    for (let i = 0; i < 10; i++) {
      store.observe({
        ...contract,
        variables: [`field${i}`],
      });
    }
    assert.equal(store.snapshot().length, 2);
  } finally {
    store.close();
  }
});

test("rejects foreign origins and discards values", () => {
  const store = openContractStore(":memory:");

  try {
    assert.equal(
      store.observe({
        ...contract,
        endpoint: "https://evil.test/graphql/abc/HomeTimeline",
      }),
      null,
    );

    store.observe({
      ...contract,
      endpoint: contract.endpoint + "?token=private-value",
      payload: { token: "private-value" },
    });

    assert.doesNotMatch(JSON.stringify(store.snapshot()), /private-value/);
  } finally {
    store.close();
  }
});
