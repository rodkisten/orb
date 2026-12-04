const origin = "http://127.0.0.1:8093";
const scope = "/terminal";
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
      for (const entry of result.secrets) {
        if (!names.includes(entry?.secretKey)) continue;
        if (Object.hasOwn(output, entry.secretKey) || typeof entry.secretValue !== "string" || !entry.secretValue)
          throw new Error("Invalid or duplicate secret");
        output[entry.secretKey] = entry.secretValue;
      }
      return output;
    },
    // Fail closed until create-only and atomic batch behavior are verified.
    async createFixed() { throw new Error("Vault writes not enabled"); },
    async createTokenPair() { throw new Error("Vault writes not enabled"); },
  };
}
