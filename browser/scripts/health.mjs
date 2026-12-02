import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

// O estado informado pelo Docker Compose não é sucesso até o Chrome estar saudável.
export function parseBrowserHealth(output) {
  const raw = String(output ?? "").trim();
  if (!raw) throw new Error("Docker Compose returned no browser status");
  const parsed = raw.startsWith("[")
    ? JSON.parse(raw)
    : raw.split(/\r?\n/).map((line) => JSON.parse(line));
  const rows = Array.isArray(parsed) ? parsed : [parsed];
  const item = rows.find(
    (row) => row?.Service === "orbrowser" && row?.Name === "orbrowser",
  );
  if (!item) throw new Error("ORBrowser container was not found");
  const state = String(item.State ?? "").toLowerCase();
  const health = String(item.Health ?? "").toLowerCase();
  return {
    service: "orbrowser",
    state,
    health,
    healthy: state === "running" && health === "healthy",
  };
}

function main() {
  const cmd = spawnSync(
    "docker",
    [
      "compose",
      "--project-directory",
      "browser",
      "-f",
      "browser/compose.yaml",
      "ps",
      "--format",
      "json",
      "orbrowser",
    ],
    { encoding: "utf8", timeout: 15000, maxBuffer: 65536 },
  );
  if (cmd.error || cmd.status !== 0) {
    throw new Error("Unable to inspect ORBrowser via Docker Compose");
  }
  const result = parseBrowserHealth(cmd.stdout);
  console.log(JSON.stringify(result));
  if (!result.healthy) {
    throw new Error(
      "ORBrowser is not healthy (state=" +
        result.state +
        ", health=" +
        result.health +
        ")",
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main();
  } catch (error) {
    console.error(String(error?.message ?? error));
    process.exitCode = 1;
  }
}
