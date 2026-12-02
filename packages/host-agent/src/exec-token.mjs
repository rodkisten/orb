import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const tokenPattern = /^[a-f0-9]{64}$/;

export async function persistHostExecToken(envFile, token) {
  if (typeof token !== "string" || !tokenPattern.test(token))
    throw new Error("Invalid Host Agent exec token");

  let existing = "";
  try {
    existing = await readFile(envFile, "utf8");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const lines = existing
    .split(/\r?\n/)
    .filter((line) => line && !line.startsWith("ORB_EXEC_TOKEN="));
  lines.push("ORB_EXEC_TOKEN=" + token);

  await mkdir(dirname(envFile), { recursive: true, mode: 0o700 });

  const temporary =
    envFile + ".tmp-" + process.pid + "-" + randomUUID();

  await writeFile(temporary, lines.join("\n") + "\n", {
    mode: 0o600,
    flag: "wx",
  });
  await rename(temporary, envFile);
  await chmod(envFile, 0o600);

  return { configured: true };
}
