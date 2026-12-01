import { appendFile, mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";

function tmuxNotify(message, env) {
  return new Promise((resolve) => {
    const child = spawn("tmux", ["display-message", "-a", message], {
      env,
      stdio: "ignore",
    });
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
}

export async function notifyTerminal(stateDirectory, event, env = process.env) {
  const message =
    "🪐 Orb · " +
    event.project +
    " · " +
    event.recipe +
    " · " +
    event.status +
    (event.durationMs
      ? " · " + (event.durationMs / 1000).toFixed(1) + "s"
      : "");
  const tmuxDelivered = await tmuxNotify(message, env);
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  const file = join(stateDirectory, "notifications.ndjson");
  await appendFile(
    file,
    JSON.stringify({ ...event, message, createdAt: Date.now() }) + "\n",
    { mode: 0o600 },
  );
  return { channel: tmuxDelivered ? "tmux+shell" : "shell" };
}
