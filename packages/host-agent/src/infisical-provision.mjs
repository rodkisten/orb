import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const simpleValue = /^[A-Za-z0-9._~:@%+=,/-]+$/;

function validate(name, value, min, max) {
  if (
    typeof value !== "string" ||
    value.length < min ||
    value.length > max ||
    !simpleValue.test(value)
  )
    throw new Error("Invalid " + name);
}

export async function persistInfisicalMachineIdentity(
  envFile,
  { clientId, clientSecret, apiUrl = "http://127.0.0.1:8093" },
) {
  validate("Infisical client ID", clientId, 8, 256);
  validate("Infisical client secret", clientSecret, 16, 1024);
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
    ["INFISICAL_CLIENT_ID", clientId],
    ["INFISICAL_CLIENT_SECRET", clientSecret],
  ]);

  const kept = existing
    .split(/\r?\n/)
    .filter((line) => {
      const index = line.indexOf("=");
      if (index <= 0) return line.length > 0;
      return !updates.has(line.slice(0, index));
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
    apiUrl,
  };
}
