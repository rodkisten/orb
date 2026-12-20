import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, symlink, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readWorkspaceFile,
  editWorkspaceFile,
  workspacePath,
  listWorkspaceDirectory,
} from "../src/session-toolkit.mjs";

test("bounded workspace reads and optimistic edits", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "orb-toolkit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "note.txt"), "alpha\nbeta\n");
  const read = await readWorkspaceFile(root, "note.txt", 2, 1);
  assert.deepEqual(read.lines, ["beta"]);
  await assert.rejects(
    editWorkspaceFile(root, "note.txt", {
      expectedSha256: "wrong",
      search: "beta",
      replacement: "x",
    }),
    /conflict/,
  );
  await editWorkspaceFile(root, "note.txt", {
    expectedSha256: read.sha256,
    search: "beta",
    replacement: "x",
  });
  assert.equal(await readFile(join(root, "note.txt"), "utf8"), "alpha\nx\n");
  await assert.rejects(workspacePath(root, "../escape"));
  await assert.rejects(workspacePath(root, ".git/config"));
  await symlink("/etc/passwd", join(root, "link"));
  await assert.rejects(readWorkspaceFile(root, "link"), /Symbolic/);
  assert.equal((await listWorkspaceDirectory(root, ".")).entries.length, 2);
});

test("exclusive creation and bounded literal search", async (t) => {
  const { writeWorkspaceFile, searchWorkspace } =
    await import("../src/session-toolkit.mjs");
  const root = await mkdtemp(join(tmpdir(), "orb-toolkit-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const result = await writeWorkspaceFile(root, "new.txt", {
    text: "one\nneedle\n",
  });
  await assert.rejects(
    writeWorkspaceFile(root, "new.txt", { text: "overwrite" }),
  );
  assert.equal((await searchWorkspace(root, "needle")).matches[0].line, 2);
  await writeWorkspaceFile(root, "new.txt", {
    text: "updated",
    expectedSha256: result.sha256,
  });
  assert.equal((await searchWorkspace(root, "needle")).matches.length, 0);
});
