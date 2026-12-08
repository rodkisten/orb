import test from "node:test";
import assert from "node:assert/strict";
import { backupRef, syncProjectCheckout } from "../src/git-sync.mjs";

const project = {
  name: "orb",
  repository: "rodkisten/orb",
  branch: "main",
};

function fakeRun(outputs) {
  const calls = [];
  const run = async (argv, capture = false) => {
    calls.push({ argv, capture });
    const key = argv.join(" ");
    if (Object.hasOwn(outputs, key)) return outputs[key];
    return "";
  };
  return { run, calls };
}

test("backup ref is deterministic and namespaced", () => {
  const ref = backupRef(
    project,
    "a".repeat(40),
    Date.UTC(2026, 10, 29, 20, 50, 0),
  );
  assert.equal(ref, "refs/orb-host/backups/orb/20261129205000-aaaaaaaaaaaa");
});

test("clean behind checkout fast-forwards", async () => {
  const local = "a".repeat(40);
  const remote = "b".repeat(40);
  const { run, calls } = fakeRun({
    "git status --porcelain --untracked-files=no": "",
    "git remote get-url origin": "https://github.com/rodkisten/orb.git",
    "git rev-parse HEAD": local,
    "git rev-parse origin/main": remote,
    "git rev-list --left-right --count HEAD...origin/main": "0\t3",
  });
  const result = await syncProjectCheckout(project, run);
  assert.equal(result.mode, "fast-forward");
  assert.equal(result.sha, remote);
  assert.ok(
    calls.some(
      ({ argv }) =>
        argv.join(" ") ===
        "git merge --ff-only --no-overwrite-ignore origin/main",
    ),
  );
});

test("clean divergent checkout is backed up before reset", async () => {
  const local = "c".repeat(40);
  const remote = "d".repeat(40);
  const { run, calls } = fakeRun({
    "git status --porcelain --untracked-files=no": "",
    "git remote get-url origin": "git@github.com:rodkisten/orb.git",
    "git rev-parse HEAD": local,
    "git rev-parse origin/main": remote,
    "git rev-list --left-right --count HEAD...origin/main": "1\t9",
  });
  const result = await syncProjectCheckout(
    project,
    run,
    Date.UTC(2026, 10, 29, 20, 50, 0),
  );
  assert.equal(result.mode, "reset-with-backup");
  assert.equal(
    result.backupRef,
    "refs/orb-host/backups/orb/20261129205000-cccccccccccc",
  );
  const update = calls.find(
    ({ argv }) => argv[0] === "git" && argv[1] === "update-ref",
  );
  const reset = calls.find(
    ({ argv }) => argv.join(" ") === "git reset --keep origin/main",
  );
  assert.deepEqual(update.argv, [
    "git",
    "update-ref",
    "refs/orb-host/backups/orb/20261129205000-cccccccccccc",
    local,
  ]);
  assert.ok(reset);
});

test("dirty checkout with wrong origin is never mutated", async () => {
  const { run, calls } = fakeRun({
    "git status --porcelain --untracked-files=no": " M package.json",
  });
  await assert.rejects(syncProjectCheckout(project, run), /origin mismatch/);
  assert.equal(calls.length, 2);
});

test("tracked edits are stashed before switching", async () => {
  const sha = "a".repeat(40);
  const { run, calls } = fakeRun({
    "git status --porcelain --untracked-files=no": " M package.json",
    "git remote get-url origin": "https://github.com/rodkisten/orb.git",
    "git rev-parse HEAD": sha,
    "git rev-parse origin/main": sha,
  });
  await syncProjectCheckout(project, run);
  const stash = calls.findIndex(({ argv }) => argv[1] === "stash");
  const switching = calls.findIndex(({ argv }) => argv[1] === "switch");
  assert.ok(stash >= 0 && stash < switching);
});
