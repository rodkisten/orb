const HMAC = "MANAGE_TERMINAL_GATEWAY_SECRET";
const ID = "MANAGE_TERMINAL_ACCESS_CLIENT_ID";
const SECRET = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";

// Adapters must enforce the fixed vault scope and create-only semantics.
// Never return credential values or propagate upstream error bodies.
export async function provisionTerminal({
  vault,
  cloudflare,
  readHmac,
  dryRun = true,
}) {
  let created;
  let persistenceStarted = false;
  let stage = "vault-scope";
  try {
    await vault.verifyScope();
    stage = "gateway-hmac";
    const hmac = await readHmac();
    if (typeof hmac !== "string" || !/^[a-f0-9]{64}$/i.test(hmac))
      throw new Error("Invalid local HMAC");
    stage = "vault-read";
    const existing = await vault.readFixed([HMAC, ID, SECRET]);
    if (existing[HMAC] !== undefined && existing[HMAC] !== hmac)
      return { ok: false, stage, reason: "hmac-conflict" };
    const hasId = Boolean(existing[ID]);
    const hasSecret = Boolean(existing[SECRET]);
    if (hasId !== hasSecret)
      return { ok: false, stage, reason: "partial-token" };
    stage = "token-inventory";
    await cloudflare.preflight(hasId ? existing[ID] : undefined);
    const actions = [
      ...(existing[HMAC] === undefined ? ["import-hmac"] : []),
      ...(!hasId ? ["create-service-token", "persist-token-pair"] : []),
    ];
    if (dryRun) return { ok: true, dryRun: true, actions };
    stage = "import-hmac";
    if (existing[HMAC] === undefined) await vault.createFixed(HMAC, hmac);
    if (hasId) return { ok: true, reused: true };
    stage = "create-token";
    created = await cloudflare.createTerminalToken();
    if (
      !created?.id ||
      typeof created.clientId !== "string" ||
      !created.clientId ||
      typeof created.clientSecret !== "string" ||
      !created.clientSecret
    )
      throw new Error("Invalid token response");
    stage = "persist-token";
    persistenceStarted = true;
    // Adapter must commit both values atomically or report uncertainty.
    await vault.createTokenPair({
      [ID]: created.clientId,
      [SECRET]: created.clientSecret,
    });
    return { ok: true, reused: false };
  } catch {
    // A failed write may have committed remotely. Never silently retry or
    // revoke a potentially persisted token without reconciliation.
    if (created?.id && !persistenceStarted) {
      try {
        await cloudflare.revokeTerminalToken(created.id);
        return { ok: false, stage, revoked: true };
      } catch {
        return { ok: false, stage, cleanupRequired: true, tokenId: created.id };
      }
    }
    return {
      ok: false,
      stage,
      ...(created?.id
        ? { reconciliationRequired: true, tokenId: created.id }
        : ["create-token", "import-hmac"].includes(stage)
          ? { reconciliationRequired: true }
          : {}),
    };
  }
}
