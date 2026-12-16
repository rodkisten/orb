import { copyFile, mkdir, lstat, rm } from "node:fs/promises";
import { join } from "node:path";

export async function stageTrustedFormatter(context) {
  const dir = join(context, ".orb-trusted-format");
  try {
    await lstat(dir);
    throw new Error("Reserved formatter directory exists in candidate");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  await mkdir(dir, { mode: 0o700 });
  try {
    await copyFile(
      new URL("./rod-format-diff.mjs", import.meta.url),
      join(dir, "format-diff.mjs"),
    );
    await copyFile(
      new URL("./autofix-tools.mjs", import.meta.url),
      join(dir, "autofix-tools.mjs"),
    );
    for (const file of [
      "affected-workspaces.mjs",
      "affected-check.mjs",
      "oxc-check.mjs",
      "patch-generator.mjs",
      "dev-exec-patch.mjs",
      "patch-validation.mjs",
      "session-restore.mjs",
      "session-runtime.mjs",
      "dev-session-exec.mjs",
      'session-toolkit.mjs',
      'session-toolkit-cli.mjs',
    ])
      await copyFile(new URL("./" + file, import.meta.url), join(dir, file));
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
}
