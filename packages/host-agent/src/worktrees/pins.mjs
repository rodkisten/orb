import { assertSha, git } from "./git.mjs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

const fingerprintPattern = /^[a-f0-9]{64}$/;

export function snapshotRef(id, fingerprint) {
  if (!uuid.test(id)) throw new Error("INVALID_WORKTREE_ID");

  if (!fingerprintPattern.test(fingerprint))
    throw new Error("INVALID_SNAPSHOT_FINGERPRINT");

  return `refs/orb-host/snapshots/${id}/${fingerprint}`;
}

export async function pinSnapshot(directory, id, snapshot, runGit = git) {
  assertSha(snapshot.treeSha);

  const ref = snapshotRef(id, snapshot.fingerprint);

  const type = (
    await runGit(directory, ["cat-file", "-t", snapshot.treeSha])
  ).trim();

  if (type !== "tree") throw new Error("INVALID_SNAPSHOT_OBJECT");

  await runGit(directory, ["update-ref", ref, snapshot.treeSha]);

  const actual = (await runGit(directory, ["rev-parse", ref])).trim();

  if (actual !== snapshot.treeSha) throw new Error("SNAPSHOT_PIN_MISMATCH");

  return {
    ...snapshot,
    ref,
    pinned: true,
  };
}
