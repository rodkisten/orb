import { mkdir, lstat, realpath, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

// Persistent profiles are separate from the manual Chrome profile.
// A stale lock fails closed and requires operator inspection.
export async function acquireProfile(root, name) {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(name))
    throw new Error("Invalid profile name");
  const base = resolve(root);
  await mkdir(base, { recursive: true, mode: 0o700 });
  if ((await realpath(base)) !== base) throw new Error("Invalid profile root");
  const profile = join(base, name);
  await mkdir(profile, { mode: 0o700 }).catch((error) => {
    if (error.code !== "EEXIST") throw error;
  });
  const stat = await lstat(profile);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o077)
    throw new Error("Unsafe profile directory");
  const lock = join(profile, ".orb-lease");
  const handle = await open(lock, "wx", 0o600);
  let released = false;
  return {
    profile,
    async release() {
      if (released) return;
      released = true;
      await handle.close();
      await unlink(lock);
    },
  };
}
