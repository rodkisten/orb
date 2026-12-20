// Pure plans for the fixed terminal route. Application of these plans requires
// a separately authenticated operator and fresh inventories; never auto-apply.
export const TERMINAL_HOST = "terminal.migos.club";
export const TERMINAL_TUNNEL = "17e6ab82-d585-4270-a53d-7404ec8da6e3";
export const TERMINAL_TOKEN_NAME = "manage-to-terminal-gateway";
const account = "549830258550a5d0ada2e37040751904";
const zone = "ac39378c5175d7b8346a5b76d0724f31";
const uid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const audience = /^[a-f0-9]{64}$/i;
const baseRoutes = {
  "host.orb.migos.club": "http://127.0.0.1:8790",
  "browser.orb.migos.club": "http://127.0.0.1:6080",
};

export function planAccess(tokenId) {
  if (!uid.test(tokenId ?? ""))
    throw new Error("Invalid dedicated token identifier");
  return {
    application: {
      name: "Rod Terminal Gateway",
      domain: TERMINAL_HOST,
      type: "self_hosted",
      session_duration: "1h",
    },
    policy: {
      name: "Manage gateway service identity",
      decision: "non_identity",
      include: [{ service_token: { token_id: tokenId } }],
    },
  };
}

// Preserve the exact unrelated configuration and order; reject extra routes
// rather than guessing wildcard precedence or replacing somebody's changes.
export function planIngress(snapshot, aud) {
  if (
    !audience.test(aud ?? "") ||
    !Number.isInteger(snapshot?.version) ||
    snapshot.version < 1
  )
    throw new Error("Invalid Access audience or tunnel revision");
  const config = snapshot.config;
  const ingress = config?.ingress;
  if (
    !Array.isArray(ingress) ||
    ingress.length !== 3 ||
    JSON.stringify(ingress.at(-1)) !==
      JSON.stringify({ service: "http_status:404" })
  )
    throw new Error("Unexpected tunnel ingress; reconcile before applying");
  const names = new Set();
  for (const entry of ingress.slice(0, -1)) {
    const access = entry?.originRequest?.access;
    if (
      !Object.hasOwn(baseRoutes, entry?.hostname) ||
      names.has(entry.hostname) ||
      entry.service !== baseRoutes[entry.hostname] ||
      entry.path ||
      access?.required !== true ||
      access?.teamName !== "photointel" ||
      !Array.isArray(access.audTag) ||
      !access.audTag.length ||
      !access.audTag.every((tag) => audience.test(tag)) ||
      access.audTag.includes(aud)
    )
      throw new Error("Unexpected existing route or Access configuration");
    names.add(entry.hostname);
  }
  if (config["warp-routing"]?.enabled !== false)
    throw new Error("Unexpected WARP routing configuration");
  const rule = {
    hostname: TERMINAL_HOST,
    service: "http://127.0.0.1:8791",
    originRequest: {
      access: { required: true, teamName: "photointel", audTag: [aud] },
    },
  };
  const desired = structuredClone(config);
  desired.ingress.splice(-1, 0, rule);
  return { expectedVersion: snapshot.version, config: desired };
}

export function verifyPolicy(policies, tokenId) {
  if (
    !uid.test(tokenId ?? "") ||
    !Array.isArray(policies) ||
    policies.length !== 1
  )
    throw new Error("Access policies require reconciliation");
  const p = policies[0];
  if (
    p?.decision !== "non_identity" ||
    !Array.isArray(p.include) ||
    p.include.length !== 1 ||
    p.include[0]?.service_token?.token_id !== tokenId ||
    Object.keys(p.include[0]).length !== 1 ||
    (p.exclude?.length ?? 0) !== 0 ||
    (p.require?.length ?? 0) !== 0
  )
    throw new Error(
      "Access policy must restrict to dedicated service identity",
    );
  return true;
}

export function planDns(records) {
  if (!Array.isArray(records) || records.length !== 0)
    throw new Error("Existing DNS requires reconciliation");
  return {
    type: "CNAME",
    name: TERMINAL_HOST,
    content: TERMINAL_TUNNEL + ".cfargotunnel.com",
    proxied: true,
    ttl: 1,
  };
}

export function edgePaths() {
  return {
    access: "/accounts/" + account + "/access/apps",
    tunnel:
      "/accounts/" +
      account +
      "/cfd_tunnel/" +
      TERMINAL_TUNNEL +
      "/configurations",
    dns: "/zones/" + zone + "/dns_records",
  };
}
