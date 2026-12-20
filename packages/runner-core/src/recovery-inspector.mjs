import { parseBuildHistory } from "./recovery-guard.mjs";

export function parseServiceProperties(output) {
  if (typeof output !== "string")
    throw new Error("Service properties unavailable");

  const properties = new Map();

  for (const line of output.split("\n").filter(Boolean)) {
    const match = /^([A-Za-z]+)=(.*)$/.exec(line);

    if (!match || properties.has(match[1]))
      throw new Error("Invalid service properties");

    properties.set(match[1], match[2]);
  }

  return {
    serviceState: properties.get("ActiveState"),
    mainPid: parsePid(properties.get("MainPID")),
    controlPid: parsePid(properties.get("ControlPID")),
  };
}

function parsePid(value) {
  if (typeof value !== "string" || !/^\d+$/.test(value))
    throw new Error("Invalid service PID");

  const pid = Number(value);

  if (!Number.isSafeInteger(pid)) throw new Error("Invalid service PID");

  return pid;
}

export function parseContainerNames(output) {
  if (typeof output !== "string")
    throw new Error("Container inventory unavailable");

  const names = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  for (const name of names) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name))
      throw new Error("Invalid container inventory");
  }

  return names.filter((name) => name.startsWith("orb-run-"));
}

export function collectRecoveryEvidence({
  serviceOutput,
  containerOutput,
  buildOutput,
  admission,
}) {
  return {
    ...parseServiceProperties(serviceOutput),
    draining: admission?.draining,
    containers: parseContainerNames(containerOutput),
    builds: parseBuildHistory(buildOutput),
  };
}
