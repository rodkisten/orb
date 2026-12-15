import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dockerEnvironment } from "./docker-env.mjs";

const execute = promisify(execFile);

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

const OWNER = "orb-developer-session";

export function sessionVolumeName(id) {
  if (typeof id !== "string" || !UUID.test(id))
    throw new Error("Invalid session identity");

  return `orb-session-${id}`;
}

export function sessionVolumeLabels(session) {
  sessionVolumeName(session.id);

  if (
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(session.repository ?? "") ||
    session.repository.split("/").some((part) => part === "." || part === "..")
  )
    throw new Error("Invalid session repository");

  if (!/^[a-f0-9]{40}$/.test(session.base_sha ?? ""))
    throw new Error("Invalid session base SHA");

  return {
    "orb.owner": OWNER,
    "orb.session.id": session.id,
    "orb.session.repository": session.repository,
    "orb.session.base-sha": session.base_sha,
  };
}

export function assertSessionVolume(volume, session) {
  const name = sessionVolumeName(session.id);
  const labels = sessionVolumeLabels(session);

  if (
    volume?.Name !== name ||
    volume.Driver !== "local" ||
    volume.Scope !== "local" ||
    Object.keys(volume.Options ?? {}).length !== 0 ||
    Object.entries(labels).some(
      ([key, value]) => volume.Labels?.[key] !== value,
    )
  )
    throw new Error("Unexpected session volume identity");

  return name;
}

export function createSessionVolumeAdapter({
  dockerHost,
  dockerConfig,
  executeFile = execute,
  assertCapacity = async () => {},
}) {
  if (!dockerHost || !dockerConfig)
    throw new Error("Dedicated Docker configuration required");

  const env = dockerEnvironment({
    dockerHost,
    dockerConfig,
  });

  const docker = async (args) =>
    (
      await executeFile("/usr/bin/docker", args, {
        env,
        timeout: 15000,
        maxBuffer: 1024 * 1024,
      })
    ).stdout;

  async function assertDaemon() {
    const info = JSON.parse(await docker(["info", "--format", "{{json .}}"]));

    if (
      !info.SecurityOptions?.some((option) =>
        option.split(",").includes("name=rootless"),
      )
    )
      throw new Error("Rootless Docker required");
  }

  async function inspect(session) {
    const name = sessionVolumeName(session.id);

    const output = JSON.parse(await docker(["volume", "inspect", name]));

    if (!Array.isArray(output) || output.length !== 1)
      throw new Error("Invalid volume inventory");

    assertSessionVolume(output[0], session);

    return output[0];
  }

  async function create(session) {
    const name = sessionVolumeName(session.id);
    const labels = sessionVolumeLabels(session);

    await assertDaemon();
    await assertCapacity();

    const result = await docker([
      "volume",
      "create",
      "--driver",
      "local",
      ...Object.entries(labels).flatMap(([key, value]) => [
        "--label",
        `${key}=${value}`,
      ]),
      name,
    ]);

    if (result.trim() !== name) throw new Error("Unexpected created volume");

    await inspect(session);

    return name;
  }

  async function remove(session) {
    await assertDaemon();

    const volume = await inspect(session);

    await docker(["volume", "rm", volume.Name]);

    return true;
  }

  async function inventory() {
    await assertDaemon();

    const output = await docker([
      "volume",
      "ls",
      "--filter",
      `label=orb.owner=${OWNER}`,
      "--format",
      "{{.Name}}",
    ]);

    const names = output.trim().split("\n").filter(Boolean);

    for (const name of names) {
      if (!name.startsWith("orb-session-"))
        throw new Error("Unexpected volume inventory");

      sessionVolumeName(name.slice("orb-session-".length));
    }

    return [...new Set(names)];
  }

  return {
    create,
    inspect,
    remove,
    inventory,
  };
}
