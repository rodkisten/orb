import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, rm, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const exec = promisify(execFile);

export async function materializeGitWorkspace({
  repository,
  sha,
  gitDir,
  context,
  env,
  signal,
}) {
  const runGit = (cwd, args) =>
    exec("/usr/bin/git", args, {
      cwd,
      env,
      signal,
      timeout: 120000,
      maxBuffer: 1024 * 1024,
    });

  await runGit(context, ["init", "--quiet"]);
  await runGit(context, [
    "-c",
    "protocol.file.allow=always",
    "fetch",
    "--depth=1",
    "--no-tags",
    gitDir,
    sha,
  ]);
  await runGit(context, ["update-ref", "--no-deref", "HEAD", sha]);
  await runGit(context, ["read-tree", sha]);
  await runGit(context, [
    "remote",
    "add",
    "origin",
    "https://github.com/" + repository + ".git",
  ]);
  await runGit(context, [
    "config",
    "remote.origin.fetch",
    "+refs/heads/*:refs/remotes/origin/*",
  ]);
  await rm(join(context, ".git", "FETCH_HEAD"), { force: true });

  const head = await runGit(context, ["rev-parse", "HEAD"]);
  const status = await runGit(context, ["status", "--porcelain"]);
  if (head.stdout.trim() !== sha || status.stdout.trim())
    throw new Error("Git workspace metadata mismatch");
}

// Fetch only an authorized immutable commit. Export tracked files without .git.
export function createGitCheckout({
  allowedRepositories,
  token,
  root = tmpdir(),
}) {
  const allowed = new Set(
    allowedRepositories.map((name) => name.toLowerCase()),
  );
  return async ({ repository, sha, signal, sourceOnly = false }) => {
    if (
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository) ||
      !allowed.has(repository.toLowerCase()) ||
      !/^[a-f0-9]{40}$/.test(sha)
    )
      throw new Error("Invalid checkout target");
    if (token && !/^[A-Za-z0-9_-]+$/.test(token))
      throw new Error("Invalid Git token");
    const dir = await mkdtemp(join(root, "orb-checkout-"));
    const gitDir = join(dir, "repository");
    const context = join(dir, "context");
    const cleanup = () => rm(dir, { recursive: true, force: true });
    const env = {
      PATH: "/usr/bin:/bin",
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    };
    const runGit = (cwd, args, extra = {}) =>
      exec("/usr/bin/git", args, {
        cwd,
        env,
        signal,
        timeout: 120000,
        maxBuffer: 1024 * 1024,
        ...extra,
      });
    const git = (args, extra = {}) => runGit(gitDir, args, extra);
    try {
      await mkdir(gitDir);
      await mkdir(context);
      await git(["init", "--bare"]);
      const auth = token
        ? {
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
            GIT_CONFIG_VALUE_0:
              "Authorization: Basic " +
              Buffer.from("x-access-token:" + token).toString("base64"),
          }
        : {};
      await git(
        [
          "-c",
          "http.followRedirects=false",
          "fetch",
          "--depth=1",
          "--no-tags",
          "https://github.com/" + repository + ".git",
          sha,
        ],
        { env: { ...env, ...auth } },
      );
      const { stdout } = await git(["rev-parse", "FETCH_HEAD^{commit}"]);
      if (stdout.trim() !== sha) throw new Error("Checkout SHA mismatch");
      const archive = join(dir, "source.tar");
      await git(["archive", "--format=tar", "--output=" + archive, sha]);
      await exec(
        "/usr/bin/tar",
        [
          "--extract",
          "--file",
          archive,
          "--directory",
          context,
          "--no-same-owner",
          "--no-same-permissions",
        ],
        { env, signal, timeout: 120000 },
      );
      if (sourceOnly) return { repository, sha, context, cleanup };
      const candidates = [
        "pnpm-lock.yaml",
        "package-lock.json",
        "Cargo.lock",
        "requirements.lock",
      ];
      let lock;
      for (const name of candidates) {
        const candidate = join(context, name);
        try {
          await lstat(candidate);
          lock = candidate;
          break;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      if (!lock) throw new Error("Supported lockfile required");
      const stat = await lstat(lock);
      if (!stat.isFile() || stat.size > 8 * 1024 * 1024)
        throw new Error("Invalid lockfile");
      let packageManagerVersion;
      if (lock.endsWith("pnpm-lock.yaml")) {
        const packageJson = JSON.parse(
          await readFile(join(context, "package.json"), "utf8"),
        );
        const match = /^pnpm@(\d+\.\d+\.\d+)$/.exec(
          packageJson.packageManager ?? "",
        );
        if (!match)
          throw new Error("Exact pnpm packageManager version required");
        packageManagerVersion = match[1];
      }
      const profile = lock.endsWith("package-lock.json")
        ? "npm"
        : lock.endsWith("Cargo.lock")
          ? "rust"
          : lock.endsWith("requirements.lock")
            ? "python"
            : "typescript";

      // Node jobs may need Git metadata for versioning, changelog generation,
      // workspace discovery, or repository-aware tooling. Recreate a shallow,
      // credential-free repository from the already authenticated bare fetch.
      // Runtime networking remains disabled, so this does not grant remote Git
      // access to untrusted package scripts.
      if (profile === "typescript" || profile === "npm") {
        await materializeGitWorkspace({
          repository,
          sha,
          gitDir,
          context,
          env,
          signal,
        });
      }

      return {
        repository,
        sha,
        context,
        packageManagerVersion,
        profile,
        lockfile: await readFile(lock),
        cleanup,
      };
    } catch {
      await cleanup();
      throw new Error("Git checkout failed");
    }
  };
}
