export async function requireFormatCheckout(project, run) {
  if (await run(["git", "status", "--porcelain"], true)) {
    throw new Error("Formatting requires a clean checkout");
  }

  const branch = await run(
    ["git", "symbolic-ref", "--short", "HEAD"],
    true,
  );

  if (branch !== project.branch) {
    throw new Error("Formatting branch mismatch");
  }

  const sha = await run(["git", "rev-parse", "HEAD"], true);

  await run(["git", "fetch", "origin", project.branch]);

  const remote = await run(
    ["git", "rev-parse", "FETCH_HEAD"],
    true,
  );

  if (sha !== remote) {
    throw new Error("Formatting requires remote HEAD");
  }

  return sha;
}

export async function publishFormatting(project, run, sha) {
  const head = await run(["git", "rev-parse", "HEAD"], true);
  const branch = await run(
    ["git", "symbolic-ref", "--short", "HEAD"],
    true,
  );

  if (head !== sha || branch !== project.branch) {
    throw new Error("Checkout changed during formatting");
  }

  if (!(await run(["git", "status", "--porcelain"], true))) {
    return sha;
  }

  const untracked = await run(
    ["git", "ls-files", "--others", "--exclude-standard"],
    true,
  );

  if (untracked) {
    throw new Error("Unexpected untracked formatter output");
  }

  await run(["git", "diff", "--check"]);
  await run(["git", "add", "-u"]);

  await run([
    "git",
    "-c",
    "user.name=Rod Costa",
    "commit",
    "-m",
    "style: apply automatic formatting [deploy]",
  ]);

  const commit = await run(
    ["git", "rev-parse", "HEAD"],
    true,
  );

  await run([
    "git",
    "push",
    "origin",
    "HEAD:refs/heads/" + project.branch,
  ]);

  if (await run(["git", "status", "--porcelain"], true)) {
    throw new Error("Checkout remains dirty after publication");
  }

  return commit;
}
