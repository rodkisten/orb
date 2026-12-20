import { checkTerminalEnv } from "./terminal-cli-env.mjs";
import { open, mkdir, rmdir } from "node:fs/promises";
import { constants } from "node:fs";
import { provisionTerminal } from "./terminal-secret-plan.mjs";
import { terminalCloudflare } from "./terminal-secret-cloudflare.mjs";
import { terminalVault } from "./terminal-secret-vault.mjs";

const gatewayEnv = "/etc/rod-terminal-node/gateway.env";
const lock = "/run/lock/rod-terminal-secret-provision";

export function parseHmac(contents) {
  const matches = contents
    .split(/\r?\n/)
    .filter((line) => /^\s*MANAGE_TERMINAL_GATEWAY_SECRET\s*=/.test(line));
  const match =
    matches.length === 1 &&
    matches[0].match(
      /^\s*MANAGE_TERMINAL_GATEWAY_SECRET\s*=\s*(?:([a-f0-9]{64})|"([a-f0-9]{64})"|'([a-f0-9]{64})')\s*$/i,
    );
  if (!match) throw new Error("Invalid gateway secret configuration");
  return match[1] ?? match[2] ?? match[3];
}

export async function readHmac() {
  const f = await open(
    gatewayEnv,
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
      throw new Error("Unsafe gateway secret configuration");
    return parseHmac(await f.readFile("utf8"));
  } finally {
    await f.close();
  }
}

export async function runTerminalCli(args, env, dependencies = {}) {
  if (
    args.length > 1 ||
    (args.length === 1 && !["--dry-run", "--apply"].includes(args[0]))
  )
    return { ok: false, stage: "arguments" };
  if (Number(process.versions.node.split(".")[0]) !== 24)
    return { ok: false, stage: "node-version" };
  const dryRun = args[0] !== "--apply";
  const environmentFailure = checkTerminalEnv(
    env,
    "TERMINAL_CLOUDFLARE_API_TOKEN",
  );
  if (environmentFailure) return environmentFailure;
  let locked = false;
  let stage = "vault-configuration";
  try {
    const vault = (dependencies.terminalVault ?? terminalVault)({
      projectId: env.TERMINAL_INFISICAL_PROJECT_ID,
      clientId: env.TERMINAL_INFISICAL_CLIENT_ID,
      clientSecret: env.TERMINAL_INFISICAL_CLIENT_SECRET,
    });
    stage = "cloudflare-configuration";
    const cloudflare = (dependencies.terminalCloudflare ?? terminalCloudflare)({
      apiToken: env.TERMINAL_CLOUDFLARE_API_TOKEN,
    });
    stage = "operator-lock";
    if (!dryRun) {
      await (dependencies.acquire ?? (() => mkdir(lock, { mode: 0o700 })))();
      locked = true;
    }
    stage = "provision";
    const result = await provisionTerminal({
      vault,
      cloudflare,
      readHmac: dependencies.readHmac ?? readHmac,
      dryRun,
    });
    if (locked && (result.reconciliationRequired || result.cleanupRequired))
      return { ...result, lockRetained: true };
    stage = "operator-unlock";
    if (locked) {
      await (dependencies.release ?? (() => rmdir(lock)))();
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
  const result = await runTerminalCli(process.argv.slice(2), process.env);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
