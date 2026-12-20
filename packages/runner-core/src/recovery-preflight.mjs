import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseServiceProperties } from "./recovery-inspector.mjs";

const cgroup = "/sys/fs/cgroup/system.slice/orb-runner.service/cgroup.events";

// The caller must hold the protected lifecycle lock before invoking this check.
export function verifyStoppedRunner({
  inspect = () =>
    execFileSync(
      "/usr/bin/systemctl",
      [
        "show",
        "orb-runner.service",
        "--property=ActiveState,MainPID,ControlPID",
      ],
      { encoding: "utf8", timeout: 15000 },
    ),
  readEvents = () => readFileSync(cgroup, "utf8"),
} = {}) {
  const state = parseServiceProperties(inspect());
  if (
    state.serviceState !== "inactive" ||
    state.mainPid !== 0 ||
    state.controlPid !== 0
  )
    throw new Error("Runner is not stopped");

  let events;
  try {
    events = readEvents();
  } catch (error) {
    // systemd removes empty service cgroups after stopping the unit.
    if (error.code === "ENOENT") return;
    throw error;
  }

  const populated = events
    .split("\n")
    .filter((line) => line.startsWith("populated "));
  if (populated.length !== 1 || populated[0] !== "populated 0")
    throw new Error("Runner cgroup is not confirmed empty");
}
