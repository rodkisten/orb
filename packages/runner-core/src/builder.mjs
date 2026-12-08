import { createExecutionPlan } from "./index.mjs";
import { stageTrustedFormatter } from "./trusted-format.mjs";
import { createHash } from "node:crypto";
import { readdir, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";

export async function discoverNestedLocks(root) {
  const hash = createHash("sha256");
  const directories = [];

  let visited = 0;

  async function scan(relative = "", depth = 0) {
    if (depth > 32) throw new Error("Nested package discovery depth exceeded");

    const entries = await readdir(join(root, relative), {
      withFileTypes: true,
    });

    for (const entry of entries.sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    )) {
      if (++visited > 100000)
        throw new Error("Nested package discovery limit exceeded");

      const path = join(relative, entry.name);

      if (
        entry.isDirectory() &&
        !entry.name.startsWith(".") &&
        ![
          "node_modules",
          "fixtures",
          "__fixtures__",
          "test",
          "tests",
          "__tests__",
        ].includes(entry.name)
      )
        await scan(path, depth + 1);

      if (!relative || !entry.isFile() || entry.name !== "package-lock.json")
        continue;

      if (!/^[a-zA-Z0-9_@.-]+(?:\/[a-zA-Z0-9_@.-]+)*$/.test(relative))
        throw new Error("Invalid nested package path");

      const manifest = await lstat(join(root, relative, "package.json")).catch(
        () => null,
      );

      if (!manifest?.isFile()) continue;

      const lock = await lstat(join(root, path));

      if (lock.size > 8 * 1024 * 1024 || directories.length >= 64)
        throw new Error("Nested lockfile limit exceeded");

      directories.push(relative);
      hash.update(
        JSON.stringify([
          path,
          createHash("sha256")
            .update(await readFile(join(root, path)))
            .digest("hex"),
        ]),
      );
    }
  }
  await scan();

  return { directories, digest: hash.digest("hex") };
}

import {
  createPreparationPlan,
  preparationDockerfile,
  registerPreparation,
} from "./preparation.mjs";

// The trusted checkout and build adapters must run in an isolated builder,
// never inside the execution worker or with repository-controlled credentials.
export async function prepareCommit(input, options) {
  const {
    checkout,
    build,
    registry,
    allowedRepositories,
    baseImage,
    baseImages,
    signal,
  } = options;
  signal?.throwIfAborted();
  // Validate repository and immutable SHA before invoking external adapters.
  createExecutionPlan(
    { repository: input.repository, sha: input.sha, task: "test" },
    allowedRepositories,
  );
  const source = await checkout({
    repository: input.repository,
    sha: input.sha,
    signal,
  });
  try {
    signal?.throwIfAborted();
    if (
      source.sha !== input.sha ||
      source.repository.toLowerCase() !== input.repository.toLowerCase()
    )
      throw new Error("Checkout provenance mismatch");

    const nested = ["npm", "typescript"].includes(
      source.profile ?? "typescript",
    )
      ? await discoverNestedLocks(source.context)
      : null;
    const plan = createPreparationPlan(
      {
        ...input,
        profile: source.profile,
        nestedLockDigest: nested?.digest,
        nestedDirectories: nested?.directories,
        packageManagerVersion: source.packageManagerVersion,
      },
      allowedRepositories,
      baseImages?.[source.profile ?? "typescript"] ?? baseImage,
      source.lockfile,
    );
    await stageTrustedFormatter(source.context);
    const result = await build({
      plan,
      context: source.context,
      dockerfile: preparationDockerfile(plan),
      signal,
    });
    signal?.throwIfAborted();
    if (
      createHash("sha256").update(source.lockfile).digest("hex") !==
      plan.lockDigest
    )
      throw new Error("Lockfile changed during preparation");
    registerPreparation(registry, plan, result);
    const image = registry.resolve(plan.repository, plan.sha);
    if (image !== result.image)
      throw new Error("Conflicting immutable image registration");
    return { ...plan, image };
  } finally {
    await source.cleanup();
  }
}
