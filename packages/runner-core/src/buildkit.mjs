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
  privateRegistry = false,
  local = false,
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
    ...(privateRegistry ? ["--secret", "id=npmrc,env=ORB_BUILD_NPMRC"] : []),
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
  npmToken,
  local = false,
}) {
  if (
    !/^[a-zA-Z0-9_-]+$/.test(builder) ||
    !/^[a-z0-9][a-z0-9./:_-]*$/.test(registryPrefix) ||
    !dockerConfig?.startsWith("/")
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
          privateRegistry: Boolean(
            npmToken &&
            plan.profile === "typescript" &&
            plan.repository.toLowerCase() === "rodkisten/orb",
          ),
        }),
        {
          env: {
            ...dockerEnvironment({ dockerHost, dockerConfig }),
            ...(npmToken &&
            plan.profile === "typescript" &&
            plan.repository.toLowerCase() === "rodkisten/orb"
              ? {
                  ORB_BUILD_NPMRC: `@rodkisten:registry=https://npm.pkg.github.com/\n//npm.pkg.github.com/:_authToken=${npmToken}\n`,
                }
              : {}),
          },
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
      const category =
        /401|403|unauthorized|authentication|ERR_PNPM_FETCH_40[13]/i.test(
          output,
        )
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
        },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
