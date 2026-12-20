import { createHash } from "node:crypto";
import { assertSha, git } from "./git.mjs";
import { assertSnapshotPath } from "./snapshot-policy.mjs";

// Reconcile immutable file versions without overwriting concurrent edits.
// null represents an absent file, including deletions.
export function reconcileFile(base, local, remote) {
  if (local === remote || local === base) {
    return { status: "unchanged", content: remote };
  }

  if (remote === base) {
    return { status: "apply", content: local };
  }

  return { status: "conflict" };
}

export function reconcileFiles(entries) {
  const changes = [];
  const conflicts = [];
  const seen = new Set();

  for (const { path, base, local, remote } of entries) {
    if (seen.has(path)) throw new Error("RECONCILE_DUPLICATE_PATH");
    seen.add(path);

    const result = reconcileFile(base, local, remote);

    if (result.status === "conflict") conflicts.push(path);
    if (result.status === "apply") {
      changes.push(
        result.content === null
          ? { path, delete: true }
          : { path, content: result.content },
      );
    }
  }

  return conflicts.length
    ? { status: "conflict", conflicts, changes: [] }
    : { status: "ready", conflicts: [], changes };
}

async function readVersion(directory, revision, path, runGit) {
  assertSha(revision);
  assertSnapshotPath(path);

  const entry = await runGit(directory, [
    "--literal-pathspecs",
    "ls-tree",
    "-z",
    revision,
    "--",
    path,
  ]);
  if (!entry) return null;

  const match = /^100644 blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(entry);
  if (!match || match[2] !== path)
    throw new Error("RECONCILE_UNSUPPORTED_ENTRY");

  const size = Number(
    (await runGit(directory, ["cat-file", "-s", match[1]])).trim(),
  );
  if (!Number.isSafeInteger(size) || size < 0 || size > 262144) {
    throw new Error("RECONCILE_BLOB_LIMIT");
  }

  const content = await runGit(directory, ["cat-file", "blob", match[1]]);
  if (content.includes("\0") || Buffer.byteLength(content) !== size) {
    throw new Error("RECONCILE_INVALID_CONTENT");
  }

  const actualSha = createHash("sha1")
    .update("blob " + size + "\0")
    .update(content, "utf8")
    .digest("hex");
  if (actualSha !== match[1]) throw new Error("RECONCILE_INVALID_CONTENT");
  return content;
}

export async function planReconciliation(
  directory,
  changeset,
  remoteSha,
  runGit = git,
) {
  assertSha(remoteSha);
  assertSha(changeset.baseSha);
  assertSha(changeset.treeSha);

  const entries = [];
  for (const file of changeset.files) {
    const base = await readVersion(
      directory,
      changeset.baseSha,
      file.path,
      runGit,
    );
    const local = await readVersion(
      directory,
      changeset.treeSha,
      file.path,
      runGit,
    );
    const remote = await readVersion(directory, remoteSha, file.path, runGit);

    if (local !== (file.delete ? null : file.content)) {
      throw new Error("RECONCILE_SNAPSHOT_MISMATCH");
    }

    entries.push({ path: file.path, base, local, remote });
  }

  return reconcileFiles(entries);
}
