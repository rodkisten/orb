import { git, assertSha } from "./git.mjs";
import { snapshotRef } from "./pins.mjs";
import { snapshotHash } from "./explorer.mjs";
import { assertSnapshotPath } from "./snapshot-policy.mjs";

export const changeSetLimits = Object.freeze({
  files: 50,
  fileBytes: 262144,
  payloadBytes: 1048576,
});

export async function exportChangeSet(
  directory,
  id,
  baseSha,
  fingerprint,
  runGit = git,
) {
  assertSha(baseSha);

  const ref = snapshotRef(id, fingerprint);
  const treeSha = (
    await runGit(directory, ["rev-parse", "--verify", ref])
  ).trim();

  assertSha(treeSha);

  if (snapshotHash(baseSha, treeSha) !== fingerprint)
    throw new Error("SNAPSHOT_FINGERPRINT_MISMATCH");

  const type = (await runGit(directory, ["cat-file", "-t", treeSha])).trim();

  if (type !== "tree") throw new Error("INVALID_SNAPSHOT_OBJECT");

  const raw = await runGit(directory, [
    "diff-tree",
    "--no-commit-id",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--raw",
    "--no-abbrev",
    "-r",
    "-z",
    baseSha,
    treeSha,
  ]);

  const fields = raw.split("\0");

  if (fields.pop() !== "") throw new Error("CHANGESET_INVALID_DIFF");

  if (fields.length % 2 !== 0) throw new Error("CHANGESET_INVALID_DIFF");

  if (fields.length / 2 > changeSetLimits.files)
    throw new Error("CHANGESET_FILE_LIMIT");

  const files = [];
  const seen = new Set();

  for (let i = 0; i < fields.length; i += 2) {
    const header = fields[i];
    const path = fields[i + 1];

    assertSnapshotPath(path);

    if (seen.has(path)) throw new Error("CHANGESET_DUPLICATE_PATH");

    seen.add(path);

    const match =
      /^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}) ([a-f0-9]{40}) ([AMD])$/.exec(
        header,
      );

    if (!match) throw new Error("CHANGESET_UNSUPPORTED_CHANGE");

    const [, oldMode, newMode, oldSha, newSha, status] = match;
    const regular = (mode) => mode === "100644" || mode === "100755";

    if (status === "D") {
      if (!regular(oldMode) || newMode !== "000000")
        throw new Error("CHANGESET_UNSUPPORTED_MODE");

      files.push({ path, delete: true });
      continue;
    }

    if (
      (status === "A" && (oldMode !== "000000" || newMode !== "100644")) ||
      (status === "M" && (!regular(oldMode) || oldMode !== newMode))
    )
      throw new Error("CHANGESET_UNSUPPORTED_MODE");

    if (status === "M" && oldSha === newSha)
      throw new Error("CHANGESET_UNSUPPORTED_CHANGE");

    const blobType = (
      await runGit(directory, ["cat-file", "-t", newSha])
    ).trim();

    if (blobType !== "blob") throw new Error("CHANGESET_INVALID_BLOB");

    const size = Number(
      (await runGit(directory, ["cat-file", "-s", newSha])).trim(),
    );

    if (
      !Number.isSafeInteger(size) ||
      size < 0 ||
      size > changeSetLimits.fileBytes
    )
      throw new Error("CHANGESET_BLOB_LIMIT");

    const content = await runGit(directory, ["cat-file", "blob", newSha]);

    if (content.includes("\0") || Buffer.byteLength(content, "utf8") !== size)
      throw new Error("CHANGESET_INVALID_CONTENT");

    // Verify the exact bytes, including BOM and final newline.
    const { createHash } = await import("node:crypto");

    const actualSha = createHash("sha1")
      .update("blob " + size + "\0")
      .update(content, "utf8")
      .digest("hex");

    if (actualSha !== newSha) throw new Error("CHANGESET_BLOB_MISMATCH");

    files.push({ path, content });
  }

  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  const payloadBytes = Buffer.byteLength(JSON.stringify(files));

  if (payloadBytes > changeSetLimits.payloadBytes)
    throw new Error("CHANGESET_PAYLOAD_LIMIT");

  return {
    id,
    baseSha,
    treeSha,
    fingerprint,
    files,
    fileCount: files.length,
    payloadBytes,
    empty: files.length === 0,
  };
}
