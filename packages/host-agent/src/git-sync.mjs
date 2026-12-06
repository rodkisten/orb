async function preserveOnCollision(run, argv) {
  try {
    await run(argv, true);
  } catch (error) {
    if (
      !/untracked working tree files|untracked working tree file/i.test(
        String(error),
      )
    )
      throw error;
    // Keep the stash locally; applying it here could contaminate synced builds.
    await run([
      "git",
      "stash",
      "push",
      "--include-untracked",
      "--message",
      "orb-host: untracked collision before sync",
    ]);
    await run(argv, true);
  }
}

function normalizeRepositoryUrl(value) {
  return String(value)
    .trim()
    .replace(/^git@github\.com:/, "")
    .replace(/^https?:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .toLowerCase();
}

export function backupRef(project, sha, now = Date.now()) {
  const stamp = new Date(now)
    .toISOString()
    .replace(/[-:.TZ]/g, "")
    .slice(0, 14);
  return `refs/orb-host/backups/${project.name}/${stamp}-${sha.slice(0, 12)}`;
}

export async function syncProjectCheckout(project, run, now = Date.now()) {
  const dirty = await run(
    ["git", "status", "--porcelain", "--untracked-files=no"],
    true,
  );

  const remote = await run(["git", "remote", "get-url", "origin"], true);
  if (normalizeRepositoryUrl(remote) !== project.repository.toLowerCase())
    throw new Error("Repository origin mismatch");

  await run(["git", "fetch", "--prune", "origin", project.branch]);
  if (dirty) {
    await run([
      "git",
      "stash",
      "push",
      "--message",
      "orb-host: tracked changes before sync",
    ]);
  }
  await preserveOnCollision(run, [
    "git",
    "switch",
    "--no-overwrite-ignore",
    project.branch,
  ]);

  const localSha = await run(["git", "rev-parse", "HEAD"], true);
  const remoteRef = "origin/" + project.branch;
  const remoteSha = await run(["git", "rev-parse", remoteRef], true);

  if (localSha === remoteSha)
    return {
      sha: localSha,
      mode: "current",
      backupRef: null,
      ahead: 0,
      behind: 0,
    };

  const counts = await run(
    ["git", "rev-list", "--left-right", "--count", "HEAD..." + remoteRef],
    true,
  );
  const [aheadRaw, behindRaw] = counts.trim().split(/\s+/);
  const ahead = Number(aheadRaw);
  const behind = Number(behindRaw);
  if (!Number.isSafeInteger(ahead) || !Number.isSafeInteger(behind))
    throw new Error("Unable to determine checkout divergence");

  if (ahead === 0) {
    await preserveOnCollision(run, [
      "git",
      "merge",
      "--ff-only",
      "--no-overwrite-ignore",
      remoteRef,
    ]);
    return {
      sha: remoteSha,
      mode: "fast-forward",
      backupRef: null,
      ahead,
      behind,
    };
  }

  const ref = backupRef(project, localSha, now);
  await run(["git", "update-ref", ref, localSha]);
  await preserveOnCollision(run, ["git", "reset", "--keep", remoteRef]);
  return {
    sha: remoteSha,
    mode: "reset-with-backup",
    backupRef: ref,
    ahead,
    behind,
  };
}

export async function inspectLocalCheckout(project, run) {
  const remote = await run(["git", "remote", "get-url", "origin"], true);
  if (normalizeRepositoryUrl(remote) !== project.repository.toLowerCase())
    throw new Error("Repository origin mismatch");
  const sha = await run(["git", "rev-parse", "HEAD"], true);
  const dirty = Boolean(await run(["git", "status", "--porcelain"], true));
  return {
    sha,
    mode: "local",
    dirty,
    backupRef: null,
    ahead: null,
    behind: null,
  };
}
