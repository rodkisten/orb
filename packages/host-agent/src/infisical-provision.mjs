import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const simpleValue = /^[A-Za-z0-9._~:@%+=,/-]+$/;
const managedKeys = new Set([
  "INFISICAL_API_URL",
  "INFISICAL_DOMAIN",
  "INFISICAL_CLIENT_ID",
  "INFISICAL_CLIENT_SECRET",
  "INFISICAL_TOKEN",
]);

function validate(name, value, min, max) {
  if (
    typeof value !== "string" ||
    value.length < min ||
    value.length > max ||
    !simpleValue.test(value)
  )
    throw new Error("Invalid " + name);
}

export async function persistInfisicalCredentials(
  envFile,
  {
    clientId,
    clientSecret,
    token,
    apiUrl = "http://127.0.0.1:8093",
  },
) {
  const universalAuth = Boolean(clientId || clientSecret);
  const tokenAuth = Boolean(token);

  if (universalAuth === tokenAuth)
    throw new Error(
      "Configure exactly one Infisical authentication mode",
    );

  if (universalAuth) {
    validate("Infisical client ID", clientId, 8, 256);
    validate("Infisical client secret", clientSecret, 16, 1024);
  } else {
    validate("Infisical token", token, 16, 4096);
  }

  if (apiUrl !== "http://127.0.0.1:8093")
    throw new Error("Invalid Infisical loopback URL");

  let existing = "";
  try {
    existing = await readFile(envFile, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const updates = new Map([
    ["INFISICAL_API_URL", apiUrl],
    ["INFISICAL_DOMAIN", apiUrl],
  ]);

  if (universalAuth) {
    updates.set("INFISICAL_CLIENT_ID", clientId);
    updates.set("INFISICAL_CLIENT_SECRET", clientSecret);
  } else {
    updates.set("INFISICAL_TOKEN", token);
  }

  const kept = existing.split(/\r?\n/).filter((line) => {
    const index = line.indexOf("=");
    if (index <= 0) return line.length > 0;
    return !managedKeys.has(line.slice(0, index));
  });

  for (const [key, value] of updates) kept.push(key + "=" + value);

  const output = kept.join("\n") + "\n";
  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 });
  const temporary = envFile + ".tmp-" + process.pid + "-" + randomUUID();
  await writeFile(temporary, output, { mode: 0o600, flag: "wx" });
  await rename(temporary, envFile);
  await chmod(envFile, 0o600);

  return {
    configured: true,
    authMode: universalAuth ? "universal-auth" : "token",
    apiUrl,
  };
}

export async function persistInfisicalMachineIdentity(
  envFile,
  options,
) {
  return persistInfisicalCredentials(envFile, options);
}
