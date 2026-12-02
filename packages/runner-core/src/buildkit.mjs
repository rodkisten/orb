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
    } catch {
      throw new Error("BuildKit preparation failed");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
}
