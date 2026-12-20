import { checkTerminalEnv } from "./terminal-cli-env.mjs";
import { open, mkdir, rmdir } from "node:fs/promises";
import { constants } from "node:fs";
import { spawn } from "node:child_process";
import { terminalVault } from "./terminal-secret-vault.mjs";
import { readHmac } from "./terminal-secret-cli.mjs";
import {
  terminalWorkerApi,
  planWorkerCutover,
} from "./terminal-worker-plan.mjs";

const targetFile = "/etc/rod-terminal-node/targets.json";
const lock = "/run/lock/rod-terminal-worker-cutover";
const smokePath =
  "/home/rod/code/rodverse/apps/manage-terminal-gateway/scripts/smoke.mjs";
async function readTargets() {
  const f = await open(
    targetFile,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await f.stat();
    if (
      !stat.isFile() ||
      stat.uid !== 0 ||
      stat.mode & 0o027 ||
      stat.size > 65536
    )
      throw new Error("Unsafe target configuration");
    return JSON.parse(await f.readFile("utf8"));
  } finally {
    await f.close();
  }
}
function remoteSmoke(bindings) {
  return new Promise((resolve) => {
    // Fixed executable and script path. Inspect only a bounded success marker; no credential,
    // shell command output or exception reaches operator logs.
    const child = spawn(process.execPath, [smokePath, "--remote"], {
      stdio: ["pipe", "pipe", "ignore"],
      env: { PATH: "/opt/node24/bin:/usr/bin:/bin", HOME: "/root" },
      timeout: 90000,
      killSignal: "SIGKILL",
    });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk.toString("utf8");
      if (output.length > 4096) {
        output = "";
        child.kill("SIGKILL");
      }
    });
    child.once("error", () => resolve(false));
    child.once("close", (code) =>
      resolve(
        code === 0 && output.split(/\r?\n/).includes("PASS remote edge smoke"),
      ),
    );

    child.stdin.on("error", () => resolve(false));
    child.stdin.end(
      JSON.stringify({
        clientId: bindings.MANAGE_TERMINAL_ACCESS_CLIENT_ID,
        clientSecret: bindings.MANAGE_TERMINAL_ACCESS_CLIENT_SECRET,
      }),
    );
  });
}

export async function runWorkerCli(args, env, deps = {}) {
  const dryRun =
    args.length === 0 || (args.length === 1 && args[0] === "--dry-run");
  const apply =
    args.length === 2 &&
    args[0] === "--apply" &&
    /^[a-f0-9-]{36}$/i.test(args[1]);
  if (!dryRun && !apply) return { ok: false, stage: "arguments" };
  if (Number(process.versions.node.split(".")[0]) !== 24)
    return { ok: false, stage: "node-version" };
  const environmentFailure = checkTerminalEnv(env, "TERMINAL_WORKER_API_TOKEN");
  if (environmentFailure) return environmentFailure;
  let locked = false;
  let stage = "vault-configuration";
  try {
    const vault = (deps.terminalVault ?? terminalVault)({
      projectId: env.TERMINAL_INFISICAL_PROJECT_ID,
      clientId: env.TERMINAL_INFISICAL_CLIENT_ID,
      clientSecret: env.TERMINAL_INFISICAL_CLIENT_SECRET,
    });
    stage = "cloudflare-configuration";
    const worker = (deps.terminalWorkerApi ?? terminalWorkerApi)({
      apiToken: env.TERMINAL_WORKER_API_TOKEN,
    });
    stage = "operator-lock";
    if (apply) {
      await (deps.acquire ?? (() => mkdir(lock, { mode: 0o700 })))();
      locked = true;
    }
    stage = "activation";
    const result = await planWorkerCutover({
      vault,
      worker,
      readHmac: deps.readHmac ?? readHmac,
      readTargets: deps.readTargets ?? readTargets,
      smoke: deps.smoke ?? remoteSmoke,
      probe: deps.probe,
      dryRun,
      expectedDeploymentId: apply ? args[1] : undefined,
    });
    if (locked && result.reconciliationRequired)
      return { ...result, lockRetained: true };
    stage = "operator-unlock";
    if (locked) {
      await (deps.release ?? (() => rmdir(lock)))();
      locked = false;
    }
    return result;
  } catch {
    return {
      ok: false,
      stage,
      ...(locked ? { reconciliationRequired: true, lockRetained: true } : {}),
    };
  }
}
if (import.meta.main) {
  const result = await runWorkerCli(process.argv.slice(2), process.env);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
