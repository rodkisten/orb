import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { dockerEnvironment } from "./docker-env.mjs";
import { imageReferences } from "./storage-policy.mjs";

const execute = promisify(execFile);
const idPattern = /^(?:sha256:)?[a-f0-9]{64}$/;
const lines = (value) => value.trim().split("\n").filter(Boolean);

function ids(output) {
  const values = [...new Set(lines(output))];

  if (values.some((id) => !idPattern.test(id)))
    throw new Error("Invalid Docker inventory");

  return values;
}

export function parseImageUsage(output) {
  const row = lines(output)
    .map(JSON.parse)
    .find((item) => item.Type === "Images");
  const match = /^(\d+(?:\.\d+)?)\s*(B|kB|KB|MB|GB|TB|KiB|MiB|GiB|TiB)$/.exec(
    row?.Size ?? "",
  );

  if (!match) throw new Error("Invalid Docker image usage");

  const units = {
    B: 1,
    kB: 1e3,
    KB: 1e3,
    MB: 1e6,
    GB: 1e9,
    TB: 1e12,
    KiB: 1024,
    MiB: 1024 ** 2,
    GiB: 1024 ** 3,
    TiB: 1024 ** 4,
  };

  return Math.round(Number(match[1]) * units[match[2]]);
}

async function inspectAll(docker, kind, values) {
  const results = [];

  for (let i = 0; i < values.length; i += 20) {
    const batch = values.slice(i, i + 20);
    const items = JSON.parse(await docker([kind, "inspect", ...batch]));

    if (!Array.isArray(items) || items.length !== batch.length)
      throw new Error("Incomplete Docker inventory");

    results.push(...items);
  }

  return results;
}

export function createStorageDocker({
  dockerHost,
  dockerConfig,
  data,
  builder,
  executeFile = execute,
}) {
  if (!dockerHost || !dockerConfig || !/^[a-zA-Z0-9_-]+$/.test(builder))
    throw new Error("Dedicated GC Docker configuration required");

  const env = dockerEnvironment({ dockerHost, dockerConfig });
  const docker = async (args, timeout = 15000) =>
    (
      await executeFile("/usr/bin/docker", args, {
        env,
        timeout,
        maxBuffer: 16 * 1024 * 1024,
      })
    ).stdout;

  async function assertDaemon() {
    const info = JSON.parse(await docker(["info", "--format", "{{json .}}"]));

    if (
      !info.SecurityOptions?.some((option) =>
        option.split(",").includes("name=rootless"),
      ) ||
      info.DockerRootDir !== join(data, ".local/share/docker")
    )
      throw new Error("Unexpected GC Docker daemon");
  }
  async function usedImages() {
    const containers = await inspectAll(
      docker,
      "container",
      ids(await docker(["container", "ls", "--all", "--quiet", "--no-trunc"])),
    );

    if (containers.some((item) => !/^sha256:[a-f0-9]{64}$/.test(item.Image)))
      throw new Error("Invalid container image inventory");

    return containers.map((item) => item.Image);
  }

  const imageUsage = async () =>
    parseImageUsage(
      await docker(["system", "df", "--format", "{{json .}}"], 60000),
    );

  return {
    assertDaemon,
    imageUsage,
    async inventory() {
      const images = await inspectAll(
        docker,
        "image",
        ids(await docker(["image", "ls", "--all", "--quiet", "--no-trunc"])),
      );
      const imageBytes = await imageUsage();

      return { images, imageBytes, used: await usedImages() };
    },
    async assertIdle() {
      const active = await docker([
        "buildx",
        "history",
        "ls",
        "--builder",
        builder,
        "--filter",
        "status=running",
        "--format",
        "{{json .}}",
      ]);

      if (active.trim()) throw new Error("Active BuildKit operations remain");
    },
    async remove(candidate) {
      // Recheck refs and every container immediately before using non-force removal.
      if ((await usedImages()).includes(candidate.id)) return false;

      const [image] = await inspectAll(docker, "image", [candidate.id]);

      if (
        JSON.stringify(imageReferences(image).sort()) !==
        JSON.stringify([...candidate.refs].sort())
      )
        return false;

      const tags =
        image.RepoTags?.filter((ref) => !ref.includes("<none>")) ?? [];
      // Removing a final tag also drops its repository digest. For digest-only
      // pulls, remove the digest explicitly rather than forcing an image ID.
      const refs = tags.length ? tags : candidate.refs;

      await docker([
        "image",
        "rm",
        "--no-prune",
        ...(refs.length ? refs : [candidate.id]),
      ]);

      return true;
    },
  };
}
