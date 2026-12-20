import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { collectRecoveryEvidence } from "./recovery-inspector.mjs";

const exec = promisify(execFile);

async function executeInspection(command, args) {
  const { stdout } = await exec(command, args, {
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
    encoding: "utf8",
  });

  return stdout;
}

export async function collectLiveRecoveryEvidence({
  admission,
  inspect = executeInspection,
}) {
  const serviceOutput = await inspect("/usr/bin/systemctl", [
    "show",
    "orb-runner.service",
    "--property=ActiveState,MainPID,ControlPID",
  ]);

  const docker = [
    "--config",
    "/var/lib/orb-runner/.docker",
    "--host",
    "unix:///run/user/1001/docker.sock",
  ];

  const containerOutput = await inspect("/usr/bin/docker", [
    ...docker,
    "ps",
    "--all",
    "--format",
    "{{.Names}}",
  ]);

  const buildOutput = await inspect("/usr/bin/docker", [
    ...docker,
    "buildx",
    "history",
    "ls",
    "--builder",
    "orb-restricted",
    "--format",
    "{{json .}}",
  ]);

  const activeBuildOutput = await inspect("/usr/bin/docker", [
    ...docker,
    "buildx",
    "history",
    "ls",
    "--builder",
    "orb-restricted",
    "--filter",
    "status=running",
    "--format",
    "{{json .}}",
  ]);

  if (typeof activeBuildOutput !== "string")
    throw new Error("Active BuildKit inventory unavailable");

  if (activeBuildOutput.trim() !== "")
    throw new Error("Active BuildKit operations remain");

  return collectRecoveryEvidence({
    serviceOutput,
    containerOutput,
    buildOutput,
    admission,
  });
}
