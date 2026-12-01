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

async function notifyPush(event, message, env) {
  if (!env.ORB_NOTIFY_URL || !["succeeded", "failed", "canceled"].includes(event.status)) return false;
  try {
    const url = new URL(env.ORB_NOTIFY_URL);
    if (url.origin !== "https://push.getnotifyapp.com" || !url.pathname.startsWith("/notify-json/")) return false;
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "🪐 Orb · " + event.project, text: message }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    // Never expose the notification URL or credentials in logs.
    return false;
  }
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
  const pushDelivered = await notifyPush(event, message, env);
  return { channel: [tmuxDelivered && "tmux", "shell", pushDelivered && "push"].filter(Boolean).join("+") };
}
