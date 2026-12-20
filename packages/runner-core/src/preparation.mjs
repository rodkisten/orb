import { createHash } from "node:crypto";
import { createExecutionPlan } from "./index.mjs";

const digest = (value) => createHash("sha256").update(value).digest("hex");

function validateBaseInputs(baseImage, lockfile) {
  if (!/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(baseImage))
    throw new Error("Digest-pinned base image required");
  if (
    !Buffer.isBuffer(lockfile) ||
    !lockfile.length ||
    lockfile.length > 8 * 1024 * 1024
  )
    throw new Error("Invalid lockfile");
}

function validateProfile(profile, packageManagerVersion) {
  if (
    profile === "typescript" &&
    !/^\d+\.\d+\.\d+$/.test(packageManagerVersion ?? "")
  )
    throw new Error("Exact pnpm version required");
  if (!["typescript", "rust", "python", "npm"].includes(profile))
    throw new Error("Unsupported profile");
}

function validateNestedDirectories(nestedDirectories) {
  if (
    nestedDirectories.length > 64 ||
    nestedDirectories.some(
      (path) =>
        typeof path !== "string" ||
        !/^[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*(?:\/[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*)*$/.test(
          path,
        ),
    )
  )
    throw new Error("Invalid nested package directories");
}

function validateDependencyFiles(
  dependencyFiles,
  profile,
  nestedDirectories,
  dependencyDigest,
) {
  if (dependencyFiles.length && !/^[a-f0-9]{64}$/.test(dependencyDigest ?? ""))
    throw new Error("Invalid dependency fingerprint");
  if (new Set(dependencyFiles).size !== dependencyFiles.length)
    throw new Error("Duplicate dependency preparation inputs");
  if (
    dependencyFiles.length &&
    (profile !== "typescript" ||
      nestedDirectories.length ||
      !dependencyFiles.includes("package.json") ||
      !dependencyFiles.includes("pnpm-lock.yaml") ||
      dependencyFiles.some(
        (file) =>
          ![
            "package.json",
            "pnpm-lock.yaml",
            "pnpm-workspace.yaml",
            ".npmrc",
          ].includes(file),
      ))
  )
    throw new Error("Invalid dependency-only preparation inputs");
}

// Preparation runs outside the execution worker, on a trusted builder.
export function createPreparationPlan(
  input,
  allowedRepositories,
  baseImage,
  lockfile,
) {
  const { repository, sha } = createExecutionPlan(
    { repository: input.repository, sha: input.sha, task: "test" },
    allowedRepositories,
  );
  validateBaseInputs(baseImage, lockfile);
  const lockDigest = digest(lockfile);
  const profile = input.profile ?? "typescript";
  const packageManagerVersion = input.packageManagerVersion;
  validateProfile(profile, packageManagerVersion);
  const nestedDirectories = Object.freeze([...(input.nestedDirectories ?? [])]);

  const nestedPnpmDirectories = Object.freeze([
    ...(input.nestedPnpmDirectories ?? []),
  ]);
  validateNestedDirectories([...nestedDirectories, ...nestedPnpmDirectories]);

  const dependencyFiles = Object.freeze([...(input.dependencyFiles ?? [])]);
  validateDependencyFiles(
    dependencyFiles,
    profile,
    [...nestedDirectories, ...nestedPnpmDirectories],
    input.dependencyDigest,
  );

  const cacheKey = digest(
    JSON.stringify([
      "orb-preparation-v16",
      input.dependencyDigest ?? null,
      dependencyFiles,
      repository,
      baseImage,
      lockDigest,
      input.nestedLockDigest ?? null,
      nestedDirectories,
      nestedPnpmDirectories,
      profile,
      packageManagerVersion ?? null,
    ]),
  );
  return Object.freeze({
    repository,
    sha,
    baseImage,
    lockDigest,
    cacheKey,
    storeKey: digest(
      JSON.stringify([
        "orb-pnpm-store-v1",
        repository,
        baseImage,
        packageManagerVersion,
      ]),
    ),
    profile,
    packageManagerVersion,
    nestedDirectories,
    nestedPnpmDirectories,
    dependencyFiles,
  });
}

export function preparationDockerfile(plan) {
  if (
    !/^[a-z0-9][a-z0-9./:_-]*@sha256:[a-f0-9]{64}$/.test(plan.baseImage) ||
    !/^[a-f0-9]{64}$/.test(plan.cacheKey)
  )
    throw new Error("Invalid preparation plan");
  validateNestedDirectories(plan.nestedPnpmDirectories ?? []);
  const split = Boolean(plan.dependencyFiles?.length);
  const sourceCopy = "COPY --chown=10001:10001 . .";
  const verifySha =
    'RUN test -d .git && test "$(git rev-parse HEAD)" = ' + plan.sha;
  return [
    "# syntax=docker/dockerfile:1",
    "FROM " + plan.baseImage,
    "USER root",
    "RUN mkdir -p /workspace /opt/cargo /opt/pnpm-cache /opt/orb-tools && chown 10001:10001 /workspace /opt/cargo /opt/pnpm-cache /opt/orb-tools",
    "WORKDIR /workspace",
    ...(plan.profile === "typescript"
      ? [
          "RUN npm install --global pnpm@" + plan.packageManagerVersion,
          "ENV PNPM_CONFIG_CACHE_DIR=/opt/pnpm-cache",
        ]
      : []),
    ...(split
      ? [
          `COPY --chown=10001:10001 ${JSON.stringify([...plan.dependencyFiles, "./"])}`,
        ]
      : [sourceCopy]),
    "ENV HOME=/tmp",
    "USER 10001:10001",
    ...(!split ? [verifySha] : []),
    ...(plan.profile === "npm"
      ? [
          "RUN --mount=type=secret,id=orb_npmrc,target=/tmp/.npmrc,uid=10001,gid=10001,mode=0400 npm ci --ignore-scripts",
        ]
      : plan.profile === "rust"
        ? ["ENV CARGO_HOME=/opt/cargo", "RUN cargo fetch --locked"]
        : plan.profile === "python"
          ? [
              "ENV PATH=/workspace/.venv/bin:$PATH",
              "RUN python -m venv .venv && .venv/bin/pip install --require-hashes --only-binary=:all: -r requirements.lock",
            ]
          : [
              "RUN --mount=type=cache,id=orb-" +
                (plan.storeKey ?? plan.cacheKey) +
                ",target=/tmp/pnpm-store,uid=10001,gid=10001,sharing=locked --mount=type=cache,id=orb-meta-" +
                (plan.storeKey ?? plan.cacheKey) +
                ",target=/opt/pnpm-cache,uid=10001,gid=10001,sharing=locked --mount=type=secret,id=orb_npmrc,target=/tmp/.npmrc,uid=10001,gid=10001,mode=0400 pnpm install --frozen-lockfile --prefer-offline --ignore-pnpmfile --ignore-scripts --store-dir=/tmp/pnpm-store --cache-dir=/opt/pnpm-cache",
            ]),
    ...(["npm", "typescript"].includes(plan.profile)
      ? (plan.nestedDirectories ?? []).map((path) => {
          if (
            !/^[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*(?:\/[a-zA-Z0-9_@-][a-zA-Z0-9_@.-]*)*$/.test(
              path,
            )
          )
            throw new Error("Invalid nested package path");

          return (
            "RUN cd /workspace/" +
            path +
            " && npm ci --userconfig=/dev/null --globalconfig=/dev/null --registry=https://registry.npmjs.org --ignore-scripts --no-audit --no-fund"
          );
        })
      : []),
    ...(plan.profile === "typescript"
      ? (plan.nestedPnpmDirectories ?? []).map(
          (path) =>
            "RUN --mount=type=cache,id=orb-" +
            (plan.storeKey ?? plan.cacheKey) +
            ",target=/tmp/pnpm-store,uid=10001,gid=10001,sharing=locked --mount=type=cache,id=orb-meta-" +
            (plan.storeKey ?? plan.cacheKey) +
            ",target=/opt/pnpm-cache,uid=10001,gid=10001,sharing=locked --mount=type=secret,id=orb_npmrc,target=/tmp/.npmrc,uid=10001,gid=10001,mode=0400 cd /workspace/" +
            path +
            " && pnpm install --ignore-workspace --frozen-lockfile --ignore-pnpmfile --ignore-scripts --prefer-offline --store-dir=/tmp/pnpm-store --cache-dir=/opt/pnpm-cache",
        )
      : []),
    ...(split ? [sourceCopy, verifySha] : []),
    ...[
      "format-diff",
      "autofix-tools",
      "oxc-check",
      "affected-workspaces",
      "affected-check",
      "patch-generator",
      "dev-exec-patch",
      "patch-validation",
      "session-restore",
      "session-runtime",
      "dev-session-exec",
      "session-toolkit",
      "session-toolkit-cli",
    ].map(
      (tool) =>
        `COPY --chown=10001:10001 .orb-trusted-format/${tool}.mjs /opt/orb-tools/${tool}.mjs`,
    ),
    "",
  ].join("\n");
}

// Only a trusted builder may publish an immutable registry digest.
export function registerPreparation(registry, plan, result) {
  if (
    result.repository !== plan.repository ||
    result.sha !== plan.sha ||
    result.lockDigest !== plan.lockDigest
  )
    throw new Error("Preparation provenance mismatch");
  return registry.register({
    repository: plan.repository,
    sha: plan.sha,
    lockDigest: plan.lockDigest,
    image: result.image,
  });
}
