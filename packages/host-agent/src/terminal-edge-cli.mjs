import { checkTerminalEnv } from "./terminal-cli-env.mjs";
import { mkdir, rmdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import {
  planAccess,
  planIngress,
  planDns,
  verifyPolicy,
  edgePaths,
  TERMINAL_HOST,
  TERMINAL_TOKEN_NAME,
} from "./terminal-edge-plan.mjs";
import { readHmac } from "./terminal-secret-cli.mjs";
import { terminalVault } from "./terminal-secret-vault.mjs";

const lock = "/run/lock/rod-terminal-edge-cutover";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const audience = /^[a-f0-9]{64}$/i;
const paths = edgePaths();
const tokenPath = paths.access.replace(/\/apps$/, "/service_tokens");
const keys = [
  "MANAGE_TERMINAL_GATEWAY_SECRET",
  "MANAGE_TERMINAL_ACCESS_CLIENT_ID",
  "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET",
];

export function terminalEdgeApi({ apiToken, fetcher = fetch }) {
  if (typeof apiToken !== "string" || !apiToken || /[\r\n\0]/.test(apiToken))
    throw new Error("Missing edge identity");
  async function request(path, method = "GET", body) {
    try {
      const response = await fetcher(
        "https://api.cloudflare.com/client/v4" + path,
        {
          method,
          redirect: "error",
          signal: AbortSignal.timeout(15000),
          headers: {
            Authorization: "Bearer " + apiToken,
            "Content-Type": "application/json",
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("HTTP failure");
      }
      const data = await response.json();
      if (data?.success !== true) throw new Error("API failure");
      return data;
    } catch {
      throw new Error("Edge API request failed");
    }
  }
  async function list(path, query = {}) {
    const data = await request(
      path +
        "?" +
        new URLSearchParams({ page: "1", per_page: "100", ...query }),
    );
    const info = data.result_info;
    if (
      !Array.isArray(data.result) ||
      !info ||
      info.page !== 1 ||
      !Number.isInteger(info.total_pages) ||
      info.total_pages < 0 ||
      info.total_pages > 1 ||
      info.total_count !== data.result.length ||
      data.result.some((x) => !x || typeof x !== "object")
    )
      throw new Error("Incomplete edge inventory");
    return data.result;
  }
  function policyPath(id) {
    if (!uuid.test(id ?? "")) throw new Error("Invalid application ID");
    return paths.access + "/" + id + "/policies";
  }
  return {
    tokens: () => list(tokenPath),
    apps: () => list(paths.access),
    policies: (id) => list(policyPath(id)),
    tunnel: async () => (await request(paths.tunnel)).result,
    dns: () => list(paths.dns, { name: TERMINAL_HOST }),
    createApp: async (tokenId) =>
      (await request(paths.access, "POST", planAccess(tokenId).application))
        .result,
    createPolicy: async (id, tokenId) =>
      (await request(policyPath(id), "POST", planAccess(tokenId).policy))
        .result,
    putTunnel: async (config) =>
      (await request(paths.tunnel, "PUT", { config })).result,
    createDns: async () =>
      (await request(paths.dns, "POST", planDns([]))).result,
  };
}

function rawDomains(app) {
  const values = [
    app.domain,
    ...(app.self_hosted_domains ?? []),
    ...(app.destinations ?? [])
      .filter((d) => d.type === "public")
      .map((d) => d.uri),
  ].filter((v) => v != null && v !== "");
  if (app.type === "self_hosted" && values.length === 0)
    throw new Error("Unknown Access scope");
  return values;
}
function domains(app) {
  return rawDomains(app).map((value) => {
    if (typeof value !== "string") throw new Error("Invalid Access scope");
    const host = value
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .split("/")[0]
      .replace(/\.$/, "");
    if (!/^[a-z0-9.*-]+$/.test(host))
      throw new Error("Unknown Access hostname");
    return host;
  });
}
function matches(host) {
  if (!host.includes("*")) return host === TERMINAL_HOST;
  // Conservative wildcard matching, including path-specific Access apps.
  const parts = host.split("*").map((s) => s.replace(/\./g, "\\."));
  return new RegExp("^" + parts.join(".*") + "$").test(TERMINAL_HOST);
}
function overlapping(apps) {
  return apps.filter((app) => domains(app).some(matches));
}
function verifyApp(apps, id, aud) {
  const found = overlapping(apps);
  if (
    found.length !== 1 ||
    found[0].id !== id ||
    found[0].aud !== aud ||
    found[0].type !== "self_hosted" ||
    found[0].name !== "Rod Terminal Gateway" ||
    rawDomains(found[0]).some(
      (d) =>
        typeof d !== "string" ||
        d
          .toLowerCase()
          .replace(/^https?:\/\//, "")
          .replace(/\/$/, "") !== TERMINAL_HOST,
    )
  )
    throw new Error("Unexpected Access application");
}
function dedicatedToken(tokens, clientId) {
  const found = tokens.filter((t) => t.name === TERMINAL_TOKEN_NAME);
  if (
    found.length !== 1 ||
    !uuid.test(found[0].id ?? "") ||
    found[0].client_id !== clientId ||
    found[0].enabled === false ||
    !(Date.parse(found[0].expires_at) > Date.now())
  )
    throw new Error("Dedicated token not provisioned");
  return found[0].id;
}
function verifyDns(records) {
  const target = planDns([]);
  if (
    records.length !== 1 ||
    Object.entries(target).some(([k, v]) => records[0][k] !== v)
  )
    throw new Error("DNS verification failed");
}

async function probeLocal() {
  const response = await fetch("http://127.0.0.1:8791/health", {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return false;
  }
  const body = await response.json();
  return body?.status === "ok" && body?.gateway === "node-ssh2";
}

export async function activateTerminalEdge({
  vault,
  edge,
  readSecret,
  probe = probeLocal,
  dryRun = true,
  expectedVersion,
}) {
  let stage = "vault",
    writeAttempted = false;
  try {
    await vault.verifyScope();
    const values = await vault.readFixed(keys);
    const hmac = await readSecret();
    if (
      !/^[a-f0-9]{64}$/i.test(hmac ?? "") ||
      hmac !== values[keys[0]] ||
      typeof values[keys[1]] !== "string" ||
      !values[keys[1]] ||
      typeof values[keys[2]] !== "string" ||
      !values[keys[2]]
    )
      throw new Error("Credential bootstrap incomplete");
    stage = "local-health";
    if (!(await probe())) throw new Error("Gateway unavailable");
    stage = "inventory";
    const tokenId = dedicatedToken(await edge.tokens(), values[keys[1]]);
    if (overlapping(await edge.apps()).length)
      throw new Error("Existing overlapping application");
    const before = await edge.tunnel();
    // Validate the original topology without knowing the newly created audience.
    planIngress(before, "f".repeat(64));
    planDns(await edge.dns());
    if (dryRun)
      return {
        ok: true,
        dryRun: true,
        tunnelVersion: before.version,
        actions: [
          "create-access-app",
          "create-service-policy",
          "protect-ingress",
          "publish-dns",
        ],
      };
    if (before.version !== expectedVersion)
      throw new Error("Tunnel revision changed");
    // Check again immediately before the first mutation.
    if (
      overlapping(await edge.apps()).length ||
      (await edge.dns()).length ||
      !isDeepStrictEqual(await edge.tunnel(), before) ||
      dedicatedToken(await edge.tokens(), values[keys[1]]) !== tokenId
    )
      throw new Error("Inventory changed");
    stage = "access-app";
    writeAttempted = true;
    const app = await edge.createApp(tokenId);
    if (!uuid.test(app?.id ?? "") || !audience.test(app?.aud ?? ""))
      throw new Error("Invalid application result");
    verifyApp(await edge.apps(), app.id, app.aud);
    stage = "access-policy";
    if ((await edge.policies(app.id)).length)
      throw new Error("Unexpected policy");
    await edge.createPolicy(app.id, tokenId);
    verifyPolicy(await edge.policies(app.id), tokenId);
    stage = "tunnel";
    const desired = planIngress(before, app.aud);
    if (!isDeepStrictEqual(await edge.tunnel(), before))
      throw new Error("Tunnel revision changed");
    await edge.putTunnel(desired.config);
    const after = await edge.tunnel();
    if (
      !Number.isInteger(after.version) ||
      after.version <= before.version ||
      !isDeepStrictEqual(after.config, desired.config)
    )
      throw new Error("Tunnel verification failed");
    stage = "dns";
    verifyApp(await edge.apps(), app.id, app.aud);
    verifyPolicy(await edge.policies(app.id), tokenId);
    if (
      !isDeepStrictEqual(await edge.tunnel(), after) ||
      dedicatedToken(await edge.tokens(), values[keys[1]]) !== tokenId
    )
      throw new Error("Protected ingress changed");
    planDns(await edge.dns());
    await edge.createDns();
    verifyDns(await edge.dns());
    verifyApp(await edge.apps(), app.id, app.aud);
    verifyPolicy(await edge.policies(app.id), tokenId);
    if (!isDeepStrictEqual(await edge.tunnel(), after))
      throw new Error("Ingress changed after DNS publication");
    return {
      ok: true,
      tunnelVersion: after.version,
      applicationId: app.id,
      next: "remote-smoke-and-worker-dry-run",
    };
  } catch {
    // Never log provider responses, credentials, or retry uncertain mutations.
    return {
      ok: false,
      stage,
      ...(writeAttempted ? { reconciliationRequired: true } : {}),
    };
  }
}

export async function runEdgeCli(args, env, deps = {}) {
  const dryRun =
    args.length === 0 || (args.length === 1 && args[0] === "--dry-run");
  const apply =
    args.length === 2 &&
    args[0] === "--apply" &&
    /^[1-9][0-9]*$/.test(args[1]) &&
    Number.isSafeInteger(Number(args[1]));
  if (!dryRun && !apply) return { ok: false, stage: "arguments" };
  if (Number(process.versions.node.split(".")[0]) !== 24)
    return { ok: false, stage: "node-version" };
  const environmentFailure = checkTerminalEnv(env, "TERMINAL_EDGE_API_TOKEN");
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
    const edge = (deps.terminalEdgeApi ?? terminalEdgeApi)({
      apiToken: env.TERMINAL_EDGE_API_TOKEN,
    });
    stage = "operator-lock";
    if (apply) {
      await (deps.acquire ?? (() => mkdir(lock, { mode: 0o700 })))();
      locked = true;
    }
    stage = "activation";
    const result = await activateTerminalEdge({
      vault,
      edge,
      readSecret: deps.readHmac ?? readHmac,
      probe: deps.probe,
      dryRun,
      expectedVersion: apply ? Number(args[1]) : undefined,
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
  const result = await runEdgeCli(process.argv.slice(2), process.env);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}
