import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./load-worker.mjs";

const { MediaCoordinator } = await loadModule(
  new URL("../src/index.ts", import.meta.url),
);

test("coordinator serializes requests and rejects excess admission", async () => {
  const coordinator = new MediaCoordinator({}, {});

  let release;

  const gate = new Promise((resolve) => {
    release = resolve;
  });

  let started = 0;

  const request = () => {
    const req = new Request("https://media.example/v1/image/transform", {
      method: "POST",
    });

    Object.defineProperty(req, "url", {
      get() {
        started++;

        return "https://media.example/healthz";
      },
    });

    return req;
  };
  // Hold the first request at the handler boundary using a deferred predecessor.
  coordinator.tail = gate;

  const pending = Array.from({ length: 16 }, () =>
    coordinator.fetch(request()),
  );

  assert.equal((await coordinator.fetch(request())).status, 429);
  assert.equal(started, 0);
  release();

  const responses = await Promise.all(pending);

  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(started, 16);
  assert.equal((await coordinator.fetch(request())).status, 200);
});

test("coordinator releases queue after handler throws", async () => {
  const coordinator = new MediaCoordinator({}, {});
  const bad = new Request("https://media.example/healthz");

  Object.defineProperty(bad, "url", {
    get() {
      throw new Error("fixture failure");
    },
  });
  await assert.rejects(coordinator.fetch(bad), /fixture failure/);
  assert.equal(
    (await coordinator.fetch(new Request("https://media.example/healthz")))
      .status,
    200,
  );
});
