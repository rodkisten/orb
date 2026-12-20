import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { requestContract, observeNetwork } from "./network-contract.mjs";

test("GraphQL contract excludes parameter values and credentials", () => {
  const url = new URL("https://api.x.com/graphql/abc/ListMembers");
  url.searchParams.set("variables", JSON.stringify({ listId: "private-id" }));
  url.searchParams.set("token", "secret");
  const result = requestContract(url.href);
  assert.deepEqual(result.variables, ["listId"]);
  assert.equal(result.operation, "ListMembers");
  assert.doesNotMatch(JSON.stringify(result), /private-id|secret/);
});

test("observer correlates status, bounds storage and detaches", () => {
  const session = new EventEmitter();
  const observer = observeNetwork(session, { maxEntries: 1 });
  for (const requestId of ["1", "2"]) {
    session.emit("Network.requestWillBeSent", {
      requestId,
      request: {
        url: "https://api.x.com/graphql/abc/ListMembers",
        method: "GET",
      },
    });
  }
  session.emit("Network.responseReceived", {
    requestId: "2",
    response: { status: 200 },
  });
  assert.equal(observer.snapshot().length, 1);
  assert.equal(observer.snapshot()[0].status, 200);
  observer.close();
  assert.equal(session.listenerCount("Network.requestWillBeSent"), 0);
});
