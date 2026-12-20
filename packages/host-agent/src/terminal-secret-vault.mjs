const origin = "http://127.0.0.1:8093";
const scope = "/terminal";
const pairKey = "MANAGE_TERMINAL_ACCESS_CREDENTIALS";
const idKey = "MANAGE_TERMINAL_ACCESS_CLIENT_ID";
const secretKey = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";
const keys = new Set([
  "MANAGE_TERMINAL_GATEWAY_SECRET",
  "MANAGE_TERMINAL_ACCESS_CLIENT_ID",
  "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET",
]);

export function terminalVault({
  projectId,
  clientId,
  clientSecret,
  fetcher = fetch,
}) {
  if (!/^[a-f0-9-]{36}$/i.test(projectId ?? "") || !clientId || !clientSecret)
    throw new Error("Missing dedicated terminal identity");
  let token;
  let verified = false;
  async function request(path, method, body, expected = 200) {
    let response;
    try {
      response = await fetcher(new URL(path, origin), {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (
        !(Array.isArray(expected) ? expected : [expected]).includes(
          response.status,
        )
      ) {
        await response.body?.cancel();
        throw new Error("Unexpected status");
      }
      if (expected === 403) {
        await response.body?.cancel();
        return;
      }
      return await response.json();
    } catch {
      throw new Error("Infisical request failed");
    }
  }
  function listPath(path) {
    return (
      "/api/v3/secrets/raw?" +
      new URLSearchParams({
        workspaceId: projectId,
        environment: "prod",
        secretPath: path,
        include_imports: "false",
        recursive: "false",
        expandSecretReferences: "false",
      })
    );
  }
  async function create(name, value) {
    if (!verified) throw new Error("Scope not verified");
    const result = await request(listPath(scope), "GET");
    if (
      !Array.isArray(result?.secrets) ||
      result.secrets.some(
        (entry) => !entry || [name, idKey, secretKey].includes(entry.secretKey),
      )
    )
      throw new Error("Existing secret or invalid inventory");
    await request(
      "/api/v3/secrets/raw/" + name,
      "POST",
      {
        workspaceId: projectId,
        environment: "prod",
        secretPath: scope,
        type: "shared",
        secretValue: value,
      },
      [200, 201],
    );
    const after = await request(listPath(scope), "GET");
    if (
      !Array.isArray(after?.secrets) ||
      after.secrets.some(
        (entry) => !entry || [idKey, secretKey].includes(entry.secretKey),
      )
    )
      throw new Error("Write verification failed");
    const matches = after.secrets.filter((entry) => entry.secretKey === name);
    if (matches?.length !== 1 || matches[0].secretValue !== value)
      throw new Error("Write verification failed");
  }
  return {
    async verifyScope() {
      verified = false;
      token = undefined;
      const auth = await request("/api/v1/auth/universal-auth/login", "POST", {
        clientId,
        clientSecret,
      });
      if (typeof auth?.accessToken !== "string" || !auth.accessToken)
        throw new Error("Authentication failed");
      token = auth.accessToken;
      const result = await request(listPath(scope), "GET");
      if (!Array.isArray(result?.secrets))
        throw new Error("Invalid secret list");
      await request(listPath("/"), "GET", undefined, 403);
      await request(listPath("/orb"), "GET", undefined, 403);
      verified = true;
    },
    async readFixed(names) {
      if (
        !verified ||
        !Array.isArray(names) ||
        names.some((name) => !keys.has(name))
      )
        throw new Error("Scope not verified");
      const result = await request(listPath(scope), "GET");
      if (!Array.isArray(result?.secrets))
        throw new Error("Invalid secret list");
      const output = Object.create(null);
      let pair;
      for (const entry of result.secrets) {
        if (entry?.secretKey === idKey || entry?.secretKey === secretKey)
          throw new Error("Legacy split credentials require reconciliation");
        if (entry?.secretKey === pairKey) {
          if (pair !== undefined) throw new Error("Duplicate credential pair");
          try {
            pair = JSON.parse(entry.secretValue);
          } catch {
            throw new Error("Invalid credential pair");
          }
          if (
            !pair ||
            typeof pair.clientId !== "string" ||
            !pair.clientId ||
            typeof pair.clientSecret !== "string" ||
            !pair.clientSecret
          )
            throw new Error("Invalid credential pair");
          continue;
        }
        if (!names.includes(entry?.secretKey)) continue;
        if (
          Object.hasOwn(output, entry.secretKey) ||
          typeof entry.secretValue !== "string" ||
          !entry.secretValue
        )
          throw new Error("Invalid or duplicate secret");
        output[entry.secretKey] = entry.secretValue;
      }
      if (pair) {
        if (names.includes(idKey)) output[idKey] = pair.clientId;
        if (names.includes(secretKey)) output[secretKey] = pair.clientSecret;
      }
      return output;
    },
    async createFixed(name, value) {
      if (
        name !== "MANAGE_TERMINAL_GATEWAY_SECRET" ||
        typeof value !== "string" ||
        !/^[a-f0-9]{64}$/i.test(value)
      )
        throw new Error("Invalid HMAC");
      await create(name, value);
    },
    async createTokenPair(values) {
      if (
        !values ||
        Object.keys(values).length !== 2 ||
        typeof values[idKey] !== "string" ||
        !values[idKey] ||
        typeof values[secretKey] !== "string" ||
        !values[secretKey]
      )
        throw new Error("Invalid pair");
      await create(
        pairKey,
        JSON.stringify({
          clientId: values[idKey],
          clientSecret: values[secretKey],
        }),
      );
    },
  };
}
