/**
 * Providers operate on an isolated checkout and return proposed repair results.
 * Unsupported diagnostics remain unresolved; AI is not enabled by default.
 */
export async function runRepairProviders(providers, context) {
  if (context.mode !== "dry-run") throw new Error("Only dry-run is supported");

  const results = [];
  const ids = new Set();

  for (const provider of providers) {
    if (!provider.id || ids.has(provider.id))
      throw new Error("Invalid provider identity");

    ids.add(provider.id);

    if (provider.kind !== "deterministic") {
      results.push({ id: provider.id, status: "disabled" });
      continue;
    }

    if (context.signal?.aborted) throw new Error("Repair cancelled");

    try {
      const result = await provider.run(context);

      if (
        !["changed", "unchanged", "unsupported", "failed"].includes(
          result?.status,
        )
      )
        throw new Error("Invalid provider result");

      results.push({ ...result, id: provider.id });
    } catch (error) {
      results.push({ id: provider.id, status: "failed", error: String(error) });
      break;
    }

    if (results.at(-1).status === "failed") break;
  }

  return results;
}
