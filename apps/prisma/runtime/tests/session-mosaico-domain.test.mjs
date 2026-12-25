import assert from "node:assert/strict";
import { test } from "node:test";
import { createMosaicoListDomain } from "../session-mosaico-domain.mjs";
import { resolveMosaicoContract } from "../session-mosaico-contracts.mjs";

const scope = {
  sessionId: "7c6a48cf-6e65-443b-9350-be5f7a8545a1",
  accountId: "100",
  listId: "200",
  userId: "300",
  operationId: "7c6a48cf-6e65-443b-9350-be5f7a8545a2",
  leaseToken: "7c6a48cf-6e65-443b-9350-be5f7a8545a3",
};
const contract = (method, operation, variables) => ({
  key: method + ":" + operation,
  lastSeen: Date.now(),
  contract: {
    method,
    operation,
    queryId: "observedId",
    variables,
    features: [],
    endpoint: "https://x.com/i/api/graphql/observedId/" + operation,
    responseSchema: { type: "object", fields: {}, truncated: true },
  },
});
const entries = () => [
  contract("GET", "listAddMemberSlotQuery", [
    "cursor",
    "userId",
    "viewerId",
    "__relay_internal__pv__xclientsfeaturesappviewerisloggedinrelayprovider",
  ]),
  contract("POST", "ListMemberAdd", ["listId", "userId"]),
];
const page = (events) => ({
  page: async () => ({ entries: events, pageSize: 10, total: events.length }),
});

function fixture({
  account = "100",
  owned = true,
  member = false,
  lease = Date.now() + 60000,
  result = { code: "ACKNOWLEDGED", until: 0 },
  catalog = entries(),
  abort = false,
} = {}) {
  const calls = [];
  const signal = new AbortController();
  const domain = createMosaicoListDomain({
    daemon: {
      tabId: async () => "tab1",
      run: async (_id, fn) => fn(null, signal.signal),
    },
    registry: page(catalog),
    fetchTargets: async () => [
      {
        id: "tab1",
        type: "page",
        url: "https://x.com/home",
        webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/tab1",
      },
    ],
    authorize: async () => {
      calls.push("authorize");

      if (abort) signal.abort();

      return lease;
    },
    connect: async () => ({
      send: async (method, params) => {
        assert.equal(method, "Runtime.evaluate");

        const input = JSON.parse(
          params.expression.slice(params.expression.lastIndexOf(")({") + 2, -1),
        );

        calls.push(input.action);

        const value =
          input.action === "identity"
            ? { code: "OK", accountId: account }
            : input.action === "membership"
              ? { code: "OK", owned, member, until: 0 }
              : result;

        return { result: { value } };
      },
      close() {},
    }),
  });

  return { domain, calls };
}

test("only the approved member mutation is dispatched after live identity and authorization", async () => {
  const { domain, calls } = fixture();

  assert.equal((await domain.run("add", scope)).code, "ACKNOWLEDGED");
  assert.deepEqual(calls, ["identity", "membership", "authorize", "add"]);
});
test("wrong account or unowned list cannot mutate", async () => {
  for (const options of [{ account: "101" }, { owned: false }]) {
    const { domain, calls } = fixture(options);
    const result = await domain.run("add", scope);

    assert.notEqual(result.code, "ACKNOWLEDGED");
    assert.ok(!calls.includes("authorize"));
    assert.ok(!calls.includes("add"));
  }
});
test("already joined, expired lease and aborted session avoid dispatch", async () => {
  for (const options of [
    { member: true },
    { lease: Date.now() },
    { abort: true },
  ]) {
    const { domain, calls } = fixture(options);

    await domain.run("add", scope);
    assert.ok(!calls.includes("add"));
  }
});
test("rejects unsupported extra arguments and malformed IDs", async () => {
  const { domain, calls } = fixture();

  assert.equal(
    (await domain.run("add", { ...scope, expression: "arbitrary" })).code,
    "INVALID_REQUEST",
  );
  assert.equal(
    (await domain.run("add", { ...scope, listId: "wrong" })).code,
    "INVALID_REQUEST",
  );
  assert.deepEqual(calls, []);
});
test("fails closed when the catalog is absent or changed", async () => {
  const drift = entries();

  drift[1].contract.variables.push("unknown");
  await assert.rejects(
    () => resolveMosaicoContract(page(drift), "add"),
    /CONTRACT_DRIFT/,
  );

  const { domain, calls } = fixture({ catalog: [] });

  assert.equal((await domain.run("add", scope)).code, "CONTRACT_UNAVAILABLE");
  assert.ok(!calls.includes("add"));
});
test("returns sanitized rate-limit and uncertain mutation outcomes", async () => {
  const until = Date.now() + 60000;

  for (const result of [
    { code: "RATE_LIMITED", until, raw: "discard" },
    { code: "MUTATION_UNCERTAIN", raw: "discard" },
  ]) {
    const { domain } = fixture({ result });
    const received = await domain.run("add", scope);

    assert.equal(received.code, result.code);
    assert.equal(received.raw, undefined);
  }
});
