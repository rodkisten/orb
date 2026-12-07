import { dockerEnvironment } from "./docker-env.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const exec = promisify(execFile);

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
    ...(npmrcSecretFile ? ["--secret", "id=orb_npmrc,src=" + npmrcSecretFile] : []),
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
    (npmrcSecretFile !== undefined && (!npmrcSecretFile.startsWith("/") || /[,\r\n]/.test(npmrcSecretFile)))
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
      await exec(
        "/usr/bin/docker",
        buildArguments({
          builder,
          image: repository + ":" + plan.sha,
          dockerfile: file,
          metadata,
          context,
          local,
          npmrcSecretFile: ["typescript", "npm"].includes(plan.profile) ? npmrcSecretFile : undefined,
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
      const output = String(error.stderr ?? "");
      const lines = output.split(/\r?\n/);
      // Only publish recognized diagnostic categories, never arbitrary build output.
      const hints = [
        [/no space left|ENOSPC/i, "Insufficient disk space"],
        [
          /unauthorized|authentication required|ERR_PNPM_FETCH_40[13]/i,
          "Registry authentication failed",
        ],
        [/ETIMEDOUT|ECONNRESET|ENOTFOUND/i, "Network connection failed"],
        [/ERR_PNPM_OUTDATED_LOCKFILE/i, "pnpm lockfile is outdated"],
        [
          /ERR_PNPM_LOCKFILE_CONFIG_MISMATCH/i,
          "pnpm lockfile configuration mismatch",
        ],
        [/failed to solve/i, "BuildKit failed to solve build graph"],
        [/exit code: [1-9][0-9]*/i, "Build step exited unsuccessfully"],
      ]
        .filter(([pattern]) => lines.some((line) => pattern.test(line)))
        .map(([, hint]) => hint);
      const category =
        /ERR_PNPM_LOCKFILE_CONFIG_MISMATCH|ERR_PNPM_OUTDATED_LOCKFILE/i.test(
          output,
        )
          ? "lockfile"
          : /unauthorized|authentication required|ERR_PNPM_FETCH_40[13]|(?:HTTP|status(?: code)?)\s*[:=]?\s*40[13]\b/i.test(output)
          ? "registry_auth"
          : /ENOSPC|no space left/i.test(output)
            ? "disk_full"
            : /ETIMEDOUT|ECONNRESET|ENOTFOUND/i.test(output)
              ? "network"
              : error.killed
                ? "timeout_or_canceled"
                : "unknown";

      throw Object.assign(new Error("BuildKit preparation failed"), {
        buildDiagnostic: {
          stage: "preparing_image",
          category,
          exitCode: Number.isInteger(error.code) ? error.code : null,
          signal:
            typeof error.signal === "string" &&
            /^SIG[A-Z0-9]+$/.test(error.signal)
              ? error.signal
              : null,
          stderrBytes: Buffer.byteLength(output),
          hints,
          message:
            hints.join("; ") ||
            "BuildKit preparation failed; inspect trusted builder logs",
        },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
