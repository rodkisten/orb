import test from "node:test";
import assert from "node:assert/strict";
import { inspectLocalCheckout } from "../src/git-sync.mjs";
import { assertJobInput } from "../src/config.mjs";
test("local inspection accepts dirty checkout without Git mutations", async () => {
  const calls = [];
  const result = await inspectLocalCheckout(
    { repository: "rodkisten/rodtui" },
    async (argv) => {
      calls.push(argv);
      return argv[1] === "remote"
        ? "git@github.com:rodkisten/rodtui.git"
        : argv[1] === "rev-parse"
          ? "a".repeat(40)
          : " M src/main.rs";
    },
  );
  assert.equal(result.dirty, true);
  assert.equal(result.mode, "local");
  assert.deepEqual(
    calls.map((a) => a[1]),
    ["remote", "rev-parse", "status"],
  );
});
test("local mode rejects administrative operations", () => {
  const projects = new Map([["orb", { repository: "rodkisten/orb" }]]);
  assert.throws(
    () =>
      assertJobInput(
        { project: "orb", recipe: "self-update", mode: "local" },
        projects,
      ),
    /synced/,
  );
  assert.equal(
    assertJobInput(
      { project: "orb", recipe: "rust-test", mode: "local" },
      projects,
    ).mode,
    "local",
  );
});
