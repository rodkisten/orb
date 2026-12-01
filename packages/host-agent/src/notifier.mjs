import { appendFile, mkdir, stat, rename } from "node:fs/promises";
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
  if (
    !env.ORB_NOTIFY_URL ||
    !["succeeded", "failed", "canceled"].includes(event.status)
  )
    return false;
  try {
    const url = new URL(env.ORB_NOTIFY_URL);
    if (
      url.origin !== "https://push.getnotifyapp.com" ||
      !url.pathname.startsWith("/notify-json/")
    )
      return false;
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "🪐 Orb · " + event.project,
        text: message,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    // Never expose the notification URL or credentials in logs.
    return false;
  }
}

const pushGroups = new Map();

function queuePush(event, message, env) {
  if (
    !env.ORB_NOTIFY_URL ||
    !["succeeded", "failed", "canceled"].includes(event.status)
  )
    return;
  const key = event.project;
  const existing = pushGroups.get(key);
  if (existing) {
    if (existing.messages.length < 20) existing.messages.push(message);
    else existing.omitted++;
    return;
  }
  const group = { messages: [message], omitted: 0 };
  pushGroups.set(key, group);
  setTimeout(() => {
    pushGroups.delete(key);
    const summary =
      group.messages.join("\n") +
      (group.omitted ? "\n+" + group.omitted + " events" : "");
    void notifyPush(event, summary, env).catch(() => {});
  }, 5000);
}

let journalQueue = Promise.resolve();

function appendNotification(file, line) {
  const operation = journalQueue.then(async () => {
    const size = await stat(file).then(
      (s) => s.size,
      (error) => {
        if (error.code === "ENOENT") return 0;
        throw error;
      },
    );
    if (size + Buffer.byteLength(line) > 10 * 1024 * 1024) {
      await rename(file, file + ".previous");
    }
    await appendFile(file, line, { mode: 0o600 });
  });
  journalQueue = operation.catch(() => {});
  return operation;
}

const recentEvents = new Map();

export async function notifyTerminal(stateDirectory, event, env = process.env) {
  const now = Date.now();
  for (const [key, time] of recentEvents)
    if (now - time > 60000) recentEvents.delete(key);
  const key = event.jobId
    ? JSON.stringify([stateDirectory, event.jobId, event.status])
    : null;
  if (key && recentEvents.has(key)) return { channel: "deduplicated" };
  if (key) recentEvents.set(key, now);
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
  await mkdir(stateDirectory, { recursive: true, mode: 0o700 });
  const file = join(stateDirectory, "notifications.ndjson");
  try {
    await appendNotification(
      file,
      JSON.stringify({ ...event, message, createdAt: Date.now() }) + "\n",
    );
  } catch (error) {
    if (key) recentEvents.delete(key);
    throw error;
  }
  // The journal is the primary delivery channel. Optional transports must not delay jobs.
  void tmuxNotify(message, env).catch(() => {});
  queuePush(event, message, env);
  return { channel: "shell" };
}
