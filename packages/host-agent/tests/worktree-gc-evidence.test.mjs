import test from "node:test";
import assert from "node:assert/strict";
import { createGcEvidence } from "../src/worktrees/gc-evidence.mjs";

const session = {
  project: "orb",
  repository: "rodkisten/orb",
  branch: "feat/example",
};
function evidence(execute, busy = false) {
  return createGcEvidence({
    store: { hasActiveProjectJobs: () => busy },
    projects: new Map([["orb", { repository: session.repository }]]),
    execute,
  });
}
test("remote evidence distinguishes open PRs from verified absence", async () => {
  for (const prs of [[], [{ number: 42 }]]) {
    const inspect = evidence(async (command, args) => {
      assert.equal(command, "gh");
      assert.ok(args.includes(session.branch));
      return { stdout: JSON.stringify(prs) };
    });
    assert.deepEqual(await inspect(session), {
      busy: false,
      openPr: prs.length > 0,
    });
  }
});
test("remote failure and active jobs protect sessions", async () => {
  assert.deepEqual(
    await evidence(async () => {
      throw Error("offline");
    })(session),
    { busy: true },
  );
  assert.deepEqual(await evidence(async () => ({ stdout: "{}" }))(session), {
    busy: true,
  });
  assert.deepEqual(
    await evidence(async () => assert.fail("unexpected query"), true)(session),
    { busy: true },
  );
});
