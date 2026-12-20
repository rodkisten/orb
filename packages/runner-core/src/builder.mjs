import { createExecutionPlan } from "./index.mjs";
import { stageTrustedFormatter } from "./trusted-format.mjs";
import { createHash } from "node:crypto";
import { readdir, readFile, lstat } from "node:fs/promises";
import { join } from "node:path";

export async function discoverNestedLocks(root) {
  const hash = createHash("sha256");
  const directories = [];
  const pnpmDirectories = [];

  let visited = 0;

  async function recordNestedLock(entry, relative, path) {
    if (
      !relative ||
      !entry.isFile() ||
      !["package-lock.json", "pnpm-lock.yaml"].includes(entry.name)
    )
      return;

    if (!/^[a-zA-Z0-9_@.-]+(?:\/[a-zA-Z0-9_@.-]+)*$/.test(relative))
      throw new Error("Invalid nested package path");

    const manifest = await lstat(join(root, relative, "package.json")).catch(
      () => null,
    );

    if (!manifest?.isFile()) return;

    const lock = await lstat(join(root, path));

    if (
      lock.size > 8 * 1024 * 1024 ||
      directories.length + pnpmDirectories.length >= 64
    )
      throw new Error("Nested lockfile limit exceeded");

    if (entry.name === "pnpm-lock.yaml") pnpmDirectories.push(relative);
    else directories.push(relative);
    hash.update(
      JSON.stringify([
        path,
        createHash("sha256")
          .update(await readFile(join(root, path)))
          .digest("hex"),
      ]),
    );
  }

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

      await recordNestedLock(entry, relative, path);
    }
  }
  await scan();

  return { directories, pnpmDirectories, digest: hash.digest("hex") };
}

async function dependencyStat(root, name) {
  return lstat(join(root, name)).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
}

async function compatibleConfig(root, name) {
  const value = await readFile(join(root, name), "utf8");
  const lines = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    name === "pnpm-workspace.yaml" &&
    (lines[0] !== "minimumReleaseAgeExclude:" ||
      lines
        .slice(1)
        .some((line) => !/^- ['"]?[@a-zA-Z0-9_./*-]+['"]?$/.test(line)))
  )
    return false;
  if (
    name === ".npmrc" &&
    lines.some(
      (line) =>
        !/^(?:@[a-zA-Z0-9_-]+:)?registry=https:\/\/[a-zA-Z0-9.-]+\/?$/.test(
          line,
        ),
    )
  )
    return false;
  return true;
}

function compatibleManifest(bytes) {
  const manifest = JSON.parse(bytes.toString());
  if (
    manifest.workspaces ||
    manifest.pnpm ||
    Object.values({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.optionalDependencies,
    }).some((value) =>
      /^(?:file:|link:|workspace:|patch:|\.\.?\/|\/)/i.test(value),
    )
  )
    return false;
  return true;
}

// Only split installs whose dependency inputs can be enumerated conservatively.
async function isCompatibleDependencyConfig(root, name, info) {
  return (
    info.isFile() && info.size <= 65536 && (await compatibleConfig(root, name))
  );
}

export async function discoverDependencyInputs(
  root,
  lockfile,
  nestedDirectories = [],
) {
  if (
    nestedDirectories.length ||
    /(?:^|[\s'"(])(?:file:|link:|workspace:|patch:|patchedDependencies:)/im.test(
      lockfile.toString(),
    )
  )
    return null;
  const files = ["package.json", "pnpm-lock.yaml"];
  const hash = createHash("sha256");
  for (const name of [
    ".dockerignore",
    ".pnpmfile.cjs",
    "pnpmfile.cjs",
    "patches",
    "node_modules",
  ]) {
    if (await dependencyStat(root, name)) return null;
  }
  for (const name of ["pnpm-workspace.yaml", ".npmrc"]) {
    const info = await dependencyStat(root, name);
    if (!info) continue;
    if (!(await isCompatibleDependencyConfig(root, name, info))) return null;
    files.push(name);
  }
  for (const name of files) {
    const info = await dependencyStat(root, name);
    if (!info?.isFile()) return null;
    const bytes = await readFile(join(root, name));
    if (name === "package.json" && !compatibleManifest(bytes)) return null;
    hash.update(
      JSON.stringify([name, createHash("sha256").update(bytes).digest("hex")]),
    );
  }
  return { files, digest: hash.digest("hex") };
}

import {
  createPreparationPlan,
  preparationDockerfile,
  registerPreparation,
} from "./preparation.mjs";

async function planCheckout(input, source, options) {
  const { allowedRepositories, baseImage, baseImages } = options;
  const nested = ["npm", "typescript"].includes(source.profile ?? "typescript")
    ? await discoverNestedLocks(source.context)
    : null;
  const dependencyInputs =
    (source.profile ?? "typescript") === "typescript"
      ? await discoverDependencyInputs(source.context, source.lockfile, [
          ...(nested?.directories ?? []),
          ...(nested?.pnpmDirectories ?? []),
        ])
      : null;
  return createPreparationPlan(
    {
      ...input,
      profile: source.profile,
      nestedLockDigest: nested?.digest,
      dependencyFiles: dependencyInputs?.files,
      dependencyDigest: dependencyInputs?.digest,
      nestedDirectories: nested?.directories,
      nestedPnpmDirectories: nested?.pnpmDirectories,
      packageManagerVersion: source.packageManagerVersion,
    },
    allowedRepositories,
    baseImages?.[source.profile ?? "typescript"] ?? baseImage,
    source.lockfile,
  );
}

// The trusted checkout and build adapters must run in an isolated builder,
// never inside the execution worker or with repository-controlled credentials.
export async function prepareCommit(input, options) {
  const { checkout, build, registry, allowedRepositories, signal } = options;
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

    const plan = await planCheckout(input, source, options);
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
