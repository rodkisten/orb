#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import ts from "./legacy-compiler.mjs";
import { planNativeMigration } from "./cli-migration.mjs";
import { inspectCli } from "./cli-discovery.mjs";
import { buildCliIR } from "./cli-ir.mjs";
import { generateCliManifest } from "./cli-manifest.mjs";

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      name: { type: "string" },
      version: { type: "string" },
      entrypoint: { type: "string" },
    },
  });
  const [action, path] = positionals;
  if (
    positionals.length !== 2 ||
    !["inspect", "generate", "migrate"].includes(action)
  ) {
    throw new Error(
      "Usage: cli-tool.mjs inspect|generate|migrate FILE [--name NAME --version VERSION --entrypoint PATH]",
    );
  }
  const source = await readFile(path, "utf8");
  if (Buffer.byteLength(source) > 1024 * 1024)
    throw new Error("Source exceeds 1 MiB");
  const ir = buildCliIR(inspectCli(ts, path, source));
  const result =
    action === "inspect"
      ? ir
      : action === "migrate"
        ? planNativeMigration(ir)
        : generateCliManifest(ir, values);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

main().catch((error) => {
  process.stderr.write("orb cli discovery: " + error.message + "\n");
  process.exitCode = 1;
});
