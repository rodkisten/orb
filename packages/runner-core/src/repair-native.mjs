import {
  resolveAutofixTools,
  resolveCodeStandardsBinary,
} from "./autofix-tools.mjs";

/** Resolve installed tools only; never download executables during repair. */
export function nativeRepairProviders() {
  return [
    nativeProvider("oxfmt", ["."]),
    nativeProvider("oxlint", ["--fix", "."]),
    nativeProvider("oxfmt", ["."], "oxfmt-final"),
  ];
}

function nativeProvider(engine, args, id = engine) {
  return {
    id,
    kind: "deterministic",
    async run({ root, execute, fingerprint }) {
      const tools = resolveAutofixTools(root, "package.json");
      const binary =
        tools.available[engine]?.binary ??
        resolveCodeStandardsBinary(root, engine);

      if (!binary) return { status: "unsupported", reason: "Tool unavailable" };

      const before = await fingerprint();
      const result = await execute(binary, args);
      const after = await fingerprint();

      return {
        status:
          result.error ||
          (result.exitCode !== 0 &&
            !(engine === "oxlint" && result.exitCode === 1))
            ? "failed"
            : before === after
              ? "unchanged"
              : "changed",
        exitCode: result.exitCode,
        remainingDiagnostics: engine === "oxlint" && result.exitCode === 1,
        durationMs: result.durationMs,
      };
    },
  };
}
