import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
console.log("INFO Starting kitchen sink");
console.log(
  JSON.stringify(
    {
      project: "orb",
      ok: true,
      count: 42,
      nested: { items: ["alpha", "beta", null] },
    },
    null,
    2,
  ),
);
console.log(JSON.stringify({ event: "progress", percent: 50 }));
console.log("\x1b[32mSUCCESS\x1b[0m ANSI preserved");
console.warn("WARN Example warning");
console.error(
  "src/example.ts(12,4): error TS2322: Type 'string' is not assignable to type 'number'.",
);
for (const [runtime, file] of [
  ["python3", "python.py"],
  ["sh", "shell.sh"],
]) {
  const result = spawnSync(
    runtime,
    [fileURLToPath(new URL(file, import.meta.url))],
    { stdio: "inherit" },
  );
  if (result.error) console.warn(runtime + ": " + result.error.message);
}
await new Promise((resolve) => setTimeout(resolve, 300));
console.log("INFO Streaming complete", process.argv.slice(2));
process.exitCode = process.argv.includes("--fail") ? 7 : 0;
