/** Produce review-only parser migration proposals from conservative CLI evidence. */
export function planNativeMigration(ir) {
  if (ir.version !== 1) throw new Error("Unsupported CLI IR");
  const options = Object.create(null);
  const blockers = [];
  for (const entry of ir.entries) {
    if (entry.kind !== "option") continue;
    const name = entry.name.replace(/^--/, "");
    if (
      !/^[a-zA-Z][a-zA-Z0-9-]*$/.test(name) ||
      ["constructor", "prototype", "__proto__"].includes(name)
    ) {
      blockers.push({ name: entry.name, reason: "unsupported option name" });
      continue;
    }
    if (
      entry.confidence === "ambiguous" ||
      !["string", "boolean"].includes(entry.valueType)
    ) {
      blockers.push({
        name: entry.name,
        reason: "option semantics unresolved",
      });
      continue;
    }
    if (Object.hasOwn(options, name)) {
      blockers.push({ name, reason: "duplicate normalized option" });
      continue;
    }
    options[name] = { type: entry.valueType };
  }
  if (!ir.complete || !ir.safeToRewrite)
    blockers.push({ reason: "parser equivalence not established" });
  return {
    version: 1,
    target: "native",
    path: ir.path,
    safeToWrite: false,
    blockers,
    warnings: ir.warnings,
    proposedCode: [
      'import { parseArgs } from "node:util";',
      "",
      "const { values, positionals } = parseArgs({",
      "  args: process.argv.slice(2),",
      "  allowPositionals: true,",
      "  options: " +
        JSON.stringify(options, null, 2).replaceAll("\n", "\n  ") +
        ",",
      "});",
    ].join("\n"),
  };
}
