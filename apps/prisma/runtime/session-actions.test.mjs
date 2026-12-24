import test from "node:test";
import assert from "node:assert/strict";
import {
  executeSessionAction,
  executeSessionBatch,
} from "./session-actions.mjs";

function fakePage() {
  return {
    gotos: [],
    wheeled: [],
    front: 0,
    async goto(url) {
      this.gotos.push(url);
    },
    async bringToFront() {
      this.front++;
    },
    mouse: {
      async wheel(x, y) {
        this.wheeled ? this.wheeled.push([x, y]) : undefined;
      },
    },
    locator() {
      return {
        async ariaSnapshot() {
          return "snapshot-body";
        },
      };
    },
  };
}

const freshSignal = () => new AbortController().signal;

test("batch runs allowed steps in order and returns per-step results", async () => {
  const page = fakePage();

  page.mouse.wheel = async (x, y) => page.wheeled.push([x, y]);

  const result = await executeSessionBatch(page, freshSignal(), {
    steps: [
      { action: "navigate", url: "https://example.com" },
      { action: "wait", ms: 1 },
      { action: "scroll", deltaY: 120 },
      { action: "activate" },
      { action: "snapshot" },
    ],
  });

  assert.equal(page.gotos[0], "https://example.com");
  assert.deepEqual(page.wheeled, [[0, 120]]);
  // scroll and activate each bring the page to front.
  assert.equal(page.front, 2);
  assert.deepEqual(result.results, [
    { navigated: true },
    { waited: true, ms: 1 },
    { scrolled: true, deltaY: 120 },
    { activated: true },
    { snapshot: "snapshot-body" },
  ]);
});

test("batch rejects element-targeted actions (click/fill)", async () => {
  const page = fakePage();

  await assert.rejects(
    executeSessionBatch(page, freshSignal(), {
      steps: [{ action: "click", ref: "e1", token: "x" }],
    }),
    (error) => error.code === "UNSUPPORTED_ACTION",
  );
});

test("batch rejects empty and oversized step lists", async () => {
  const page = fakePage();

  await assert.rejects(
    executeSessionBatch(page, freshSignal(), { steps: [] }),
    (error) => error.code === "INVALID_REQUEST",
  );
  await assert.rejects(
    executeSessionBatch(page, freshSignal(), {
      steps: Array.from({ length: 33 }, () => ({ action: "activate" })),
    }),
    (error) => error.code === "INVALID_REQUEST",
  );
});

test("batch stops on a failing step (fail-fast)", async () => {
  const page = fakePage();

  let calls = 0;

  const action = async () => {
    calls++;

    if (calls === 2)
      throw Object.assign(new Error("boom"), { code: "OPERATION_FAILED" });

    return { ok: true };
  };

  await assert.rejects(
    executeSessionBatch(
      page,
      freshSignal(),
      {
        steps: [
          { action: "activate" },
          { action: "activate" },
          { action: "activate" },
        ],
      },
      action,
    ),
    /boom/,
  );
  assert.equal(calls, 2);
});

test("wait action honours a pre-aborted signal", async () => {
  const controller = new AbortController();

  controller.abort();
  await assert.rejects(
    executeSessionAction(fakePage(), controller.signal, {
      action: "wait",
      ms: 1000,
    }),
  );
});

test("wait action resolves for a short duration", async () => {
  const out = await executeSessionAction(fakePage(), freshSignal(), {
    action: "wait",
    ms: 1,
  });

  assert.deepEqual(out, { waited: true, ms: 1 });
});
