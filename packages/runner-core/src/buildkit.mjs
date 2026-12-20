import { dockerEnvironment } from "./docker-env.mjs";
import { runAbortableProcess } from "./abortable-process.mjs";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

export function preparedImageRepository(registryPrefix, repository) {
  const prefix = registryPrefix.replace(/\/+$/, "").toLowerCase();
  const normalizedRepository = repository.toLowerCase();
  const [owner, name] = normalizedRepository.split("/");

  if (!owner || !name) throw new Error("Invalid repository");

  const lastPrefixSegment = prefix.split("/").at(-1);
  return lastPrefixSegment === owner
    ? prefix + "/" + name
    : prefix + "/" + normalizedRepository;
}

export function buildArguments({
  builder,
  image,
  dockerfile,
  metadata,
  context,
  local = false,
  npmrcSecretFile,
}) {
  return [
    "buildx",
    "build",
    "--builder",
    builder,
    "--platform",
    "linux/amd64",
    "--file",
    dockerfile,
    "--metadata-file",
    metadata,
    "--tag",
    image,
    local ? "--load" : "--push",
    "--provenance=false",
    "--progress=plain",
    ...(npmrcSecretFile
      ? ["--secret", "id=orb_npmrc,src=" + npmrcSecretFile]
      : []),
    "--",
    context,
  ];
}

// Run on a dedicated trusted builder with preconfigured registry authentication.
export function createBuildkitAdapter({
  builder,
  registryPrefix,
  dockerConfig,
  dockerHost,
  local = false,
  npmrcSecretFile,
}) {
  if (
    !/^[a-zA-Z0-9_-]+$/.test(builder) ||
    !/^[a-z0-9][a-z0-9./:_-]*$/.test(registryPrefix) ||
    !dockerConfig?.startsWith("/") ||
    (npmrcSecretFile !== undefined &&
      (!npmrcSecretFile.startsWith("/") || /[,\r\n]/.test(npmrcSecretFile)))
  )
    throw new Error("Invalid builder configuration");
  return async ({ plan, context, dockerfile, signal }) => {
    if (
      !/^[a-f0-9]{40}$/.test(plan.sha) ||
      !/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(plan.repository) ||
      !context.startsWith("/")
    )
      throw new Error("Invalid build target");
    const dir = await mkdtemp(join(tmpdir(), "orb-build-"));
    try {
      const file = join(dir, "Dockerfile");
      const metadata = join(dir, "metadata.json");
      const repository = preparedImageRepository(
        registryPrefix,
        plan.repository,
      );
      await writeFile(file, dockerfile, { mode: 0o600 });
      // Dockerfile-specific ignore rules take precedence over repository rules.
      // Preserve exclusions, allowing only the trusted root Git metadata.
      let ignore = "";
      try {
        ignore = await readFile(join(context, ".dockerignore"), "utf8");
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await writeFile(
        file + ".dockerignore",
        ignore + "\n!/.git\n!/.git/**\n",
        { mode: 0o600 },
      );
      await runAbortableProcess(
        "/usr/bin/docker",
        buildArguments({
          builder,
          image: repository + ":" + plan.sha,
          dockerfile: file,
          metadata,
          context,
          local,
          npmrcSecretFile: ["typescript", "npm"].includes(plan.profile)
            ? npmrcSecretFile
            : undefined,
        }),
        {
          env: dockerEnvironment({ dockerHost, dockerConfig }),
          signal,
          timeout: 600000,
          maxBuffer: 4 * 1024 * 1024,
        },
      );
      const result = JSON.parse(await readFile(metadata, "utf8"));
      const digest =
        result[
          local ? "containerimage.config.digest" : "containerimage.digest"
        ];
      if (!/^sha256:[a-f0-9]{64}$/.test(digest ?? ""))
        throw new Error("Missing immutable image digest");
      return {
        repository: plan.repository,
        sha: plan.sha,
        lockDigest: plan.lockDigest,
        image: local ? digest : repository + "@" + digest,
      };
    } catch (error) {
      throw buildDiagnosticError(error);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}

function buildFailureCategory(error, fallback) {
  if (error.name === "TimeoutError") return "timeout";
  if (error.name === "AbortError") return "canceled";
  return fallback;
}

function buildDiagnosticError(error) {
  const output = [error.stderr, error.stdout, error.message]
    .filter(Boolean)
    .map(String)
    .join("\\n");
  const { category, hints, errorCodes } = classifyBuildFailure(
    output,
    error.killed,
  );

  return Object.assign(new Error("BuildKit preparation failed"), {
    buildDiagnostic: {
      stage: "preparing_image",
      category: buildFailureCategory(error, category),
      exitCode: Number.isInteger(error.code) ? error.code : null,
      signal:
        typeof error.signal === "string" && /^SIG[A-Z0-9]+$/.test(error.signal)
          ? error.signal
          : null,
      stderrBytes: Buffer.byteLength(String(error.stderr ?? "")),
      stdoutBytes: Buffer.byteLength(String(error.stdout ?? "")),
      hints,
      errorCodes,
      message:
        hints.join("; ") ||
        "BuildKit preparation failed; inspect trusted builder logs",
    },
  });
}

const diagnosticRules = [
  [
    "lockfile",
    /ERR_PNPM_LOCKFILE_CONFIG_MISMATCH|ERR_PNPM_OUTDATED_LOCKFILE|ERR_PNPM_FROZEN_LOCKFILE_WITH_OUTDATED_LOCKFILE/i,
    "pnpm lockfile mismatch",
  ],
  [
    "registry_auth",
    /unauthorized|authentication required|ERR_PNPM_FETCH_40[13]|(?:HTTP|status(?: code)?)\s*[:=]?\s*40[13]\b/i,
    "Registry authentication failed",
  ],
  ["disk_full", /ENOSPC|no space left/i, "Insufficient disk space"],
  [
    "offline_cache",
    /ERR_PNPM_NO_OFFLINE_TARBALL|ERR_PNPM_NO_OFFLINE_META/i,
    "Offline dependency cache is incomplete",
  ],
  [
    "dependency_policy",
    /ERR_PNPM_IGNORED_BUILDS|ERR_PNPM_MINIMUM_RELEASE_AGE|ERR_PNPM_TRUST_POLICY/i,
    "Dependency policy rejected installation",
  ],
  [
    "dependency_resolution",
    /ERR_PNPM_FETCH_404|ERR_PNPM_NO_MATCHING_VERSION|ERR_PNPM_WORKSPACE_PKG_NOT_FOUND|ERR_PNPM_PEER_DEP_ISSUES/i,
    "Dependency resolution failed",
  ],
  [
    "network",
    /ETIMEDOUT|ECONNRESET|ENOTFOUND|EAI_AGAIN/i,
    "Network connection failed",
  ],
  [
    "memory",
    /out of memory|exit code: 137\b/i,
    "Build may have exhausted memory or been killed",
  ],
  [
    "permissions",
    /EACCES|permission denied/i,
    "Build filesystem permission denied",
  ],
];

export function classifyBuildFailure(output, killed = false) {
  const matches = diagnosticRules.filter(([, pattern]) => pattern.test(output));
  const hints = matches.map(([, , hint]) => hint);
  if (/failed to solve/i.test(output))
    hints.push("BuildKit failed to solve build graph");
  if (/exit code: [1-9][0-9]*/i.test(output))
    hints.push("Build step exited unsuccessfully");
  // Fixed vocabulary only: never publish arbitrary stderr or token-shaped strings.
  const knownCodes = [
    "ERR_PNPM_NO_OFFLINE_TARBALL",
    "ERR_PNPM_NO_OFFLINE_META",
    "ERR_PNPM_IGNORED_BUILDS",
    "ERR_PNPM_MINIMUM_RELEASE_AGE",
    "ERR_PNPM_TRUST_POLICY",
    "ERR_PNPM_FETCH_404",
    "ERR_PNPM_NO_MATCHING_VERSION",
    "ERR_PNPM_WORKSPACE_PKG_NOT_FOUND",
    "ERR_PNPM_PEER_DEP_ISSUES",
    "ERR_PNPM_LOCKFILE_CONFIG_MISMATCH",
    "ERR_PNPM_OUTDATED_LOCKFILE",
    "ERR_PNPM_FETCH_401",
    "ERR_PNPM_FETCH_403",
  ];
  return {
    category: matches[0]?.[0] ?? (killed ? "timeout_or_canceled" : "unknown"),
    hints,
    errorCodes: knownCodes.filter((code) => output.includes(code)),
  };
}
