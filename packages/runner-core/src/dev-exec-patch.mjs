import { spawn } from "node:child_process";
import { generatePatch } from "./patch-generator.mjs";

const [baseSha, executable, ...args] = process.argv.slice(2);

async function main() {
  if (!/^[a-f0-9]{40}$/.test(baseSha ?? ""))
    throw new Error("Immutable base SHA required");

  if (!executable || executable.startsWith("-"))
    throw new Error("Executable required");

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      cwd: "/scratch",
      env: process.env,
      stdio: ["ignore", 2, 2],
    });

    child.once("error", reject);
    child.once("close", (code) => resolve(code ?? 1));
  });

  if (exitCode !== 0) {
    process.exitCode = exitCode;
    return;
  }

  const patch = await generatePatch({
    cwd: "/scratch",
    baseSha,
  });

  process.stdout.write(patch);
}

main().catch(() => {
  process.stderr.write("[orb-runner] Patch generation failed\n");
  process.exitCode = 1;
});
