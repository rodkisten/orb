// Report variable names only. Credentials must never be copied into diagnostics.
const identityKeys = [
  "TERMINAL_INFISICAL_PROJECT_ID",
  "TERMINAL_INFISICAL_CLIENT_ID",
  "TERMINAL_INFISICAL_CLIENT_SECRET",
];
const tokenKeys = new Set([
  "TERMINAL_CLOUDFLARE_API_TOKEN",
  "TERMINAL_EDGE_API_TOKEN",
  "TERMINAL_WORKER_API_TOKEN",
]);
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function checkTerminalEnv(env, tokenKey) {
  if (!tokenKeys.has(tokenKey))
    throw new Error("Unknown terminal credential scope");
  const keys = [...identityKeys, tokenKey];
  const missing = keys.filter(
    (key) => typeof env[key] !== "string" || env[key].trim() === "",
  );
  const invalid = keys.filter(
    (key) =>
      !missing.includes(key) &&
      (/[\r\n\0]/.test(env[key]) ||
        env[key] !== env[key].trim() ||
        (key === identityKeys[0] && !uuid.test(env[key]))),
  );
  if (missing.length || invalid.length)
    return { ok: false, stage: "environment", missing, invalid };
  return null;
}
