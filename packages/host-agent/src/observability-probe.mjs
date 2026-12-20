import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
const options = { timeout: 3000, maxBuffer: 256 * 1024 };

export async function probeObservability(run = execute) {
  try {
    const { stdout } = await run(
      "docker",
      ["ps", "-a", "--format", "{{json .}}"],
      options,
    );
    const containers = stdout
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((row) =>
        /orb|dozzle|imagor|vinyl|rustrak|ocr-origin/i.test(
          row.Names + " " + row.Image,
        ),
      )
      .slice(0, 100)
      .map((row) => ({ name: row.Names, image: row.Image, state: row.State }));
    return { available: true, containers };
  } catch {
    return {
      available: false,
      containers: [],
      reason: "docker_inventory_unavailable",
    };
  }
}
