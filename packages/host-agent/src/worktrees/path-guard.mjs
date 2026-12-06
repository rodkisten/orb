import { assertSnapshotPath } from "./snapshot-policy.mjs";
import { git } from "./git.mjs";

export function assertPublicPath(path) {
  assertSnapshotPath(path);
}

export function createPathGuard(root, runGit = git) {
  async function ignored(path) {
    assertPublicPath(path);

    const output = await runGit(root, [
      "--literal-pathspecs",
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
      "-z",
      "--",
      path,
    ]);

    if (output.length > 0) return true;

    try {
      await runGit(root, ["check-ignore", "--no-index", "--quiet", "--", path]);

      return true;
    } catch (error) {
      if (error.code === 1) return false;
      throw error;
    }
  }

  async function assertAllowed(path) {
    assertPublicPath(path);

    if (await ignored(path)) throw new Error("WORKTREE_IGNORED_PATH");
  }

  return {
    assertAllowed,

    async visible(path) {
      try {
        assertPublicPath(path);
      } catch {
        return false;
      }

      return !(await ignored(path));
    },
  };
}
