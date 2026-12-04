const origin = "http://127.0.0.1:8093";
const scope = "/terminal";
const pairKey = "MANAGE_TERMINAL_ACCESS_CREDENTIALS";
const idKey = "MANAGE_TERMINAL_ACCESS_CLIENT_ID";
const secretKey = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";
const keys = new Set(["MANAGE_TERMINAL_GATEWAY_SECRET", "MANAGE_TERMINAL_ACCESS_CLIENT_ID", "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET"]);

export function terminalVault({ projectId, clientId, clientSecret, fetcher = fetch }) {
  if (!/^[a-f0-9-]{36}$/i.test(projectId ?? "") || !clientId || !clientSecret)
    throw new Error("Missing dedicated terminal identity");
  let token;
  let verified = false;
  async function request(path, method, body, expected = 200) {
    let response;
    try {
      response = await fetcher(new URL(path, origin), {
        method, redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status !== expected) {
        await response.body?.cancel();
        throw new Error("Unexpected status");
      }
      if (expected === 403) { await response.body?.cancel(); return; }
      return await response.json();
    } catch { throw new Error("Infisical request failed"); }
  }
  function listPath(path) {
    return "/api/v3/secrets/raw?" + new URLSearchParams({
      workspaceId: projectId, environment: "prod", secretPath: path,
      include_imports: "false", recursive: "false", expandSecretReferences: "false",
    });
  }
  return {
    async verifyScope() {
      verified = false;
      const auth = await request("/api/v1/auth/universal-auth/login", "POST", { clientId, clientSecret });
      if (typeof auth?.accessToken !== "string" || !auth.accessToken) throw new Error("Authentication failed");
      token = auth.accessToken;
      const result = await request(listPath(scope), "GET");
      if (!Array.isArray(result?.secrets)) throw new Error("Invalid secret list");
      await request(listPath("/"), "GET", undefined, 403);
      await request(listPath("/orb"), "GET", undefined, 403);
      verified = true;
    },
    async readFixed(names) {
      if (!verified || !Array.isArray(names) || names.some(name => !keys.has(name)))
        throw new Error("Scope not verified");
      const result = await request(listPath(scope), "GET");
      if (!Array.isArray(result?.secrets)) throw new Error("Invalid secret list");
      const output = Object.create(null);
      let pair;
      for (const entry of result.secrets) {
        if (entry?.secretKey === idKey || entry?.secretKey === secretKey) throw new Error("Legacy split credentials require reconciliation");
        if (entry?.secretKey === pairKey) {
          if (pair !== undefined) throw new Error("Duplicate credential pair");
          try { pair = JSON.parse(entry.secretValue); } catch { throw new Error("Invalid credential pair"); }
          if (!pair || typeof pair.clientId !== "string" || !pair.clientId || typeof pair.clientSecret !== "string" || !pair.clientSecret) throw new Error("Invalid credential pair");
          continue;
        }
        if (!names.includes(entry?.secretKey)) continue;
        if (Object.hasOwn(output, entry.secretKey) || typeof entry.secretValue !== "string" || !entry.secretValue)
          throw new Error("Invalid or duplicate secret");
        output[entry.secretKey] = entry.secretValue;
      }
      if (pair) {
        if (names.includes(idKey)) output[idKey] = pair.clientId;
        if (names.includes(secretKey)) output[secretKey] = pair.clientSecret;
      }
      return output;
    },
    // Fail closed until the single-secret create-only API is verified.
    async createFixed() { throw new Error("Vault writes not enabled"); },
    async createTokenPair() { throw new Error("Vault writes not enabled"); },
  };
}
