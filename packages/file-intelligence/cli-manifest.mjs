const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/;

/** Generate a discovery-only OPP manifest. Unscoped evidence is never promoted to validation. */
export function generateCliManifest(ir, identity) {
  if (ir.version !== 1 || !Array.isArray(ir.entries))
    throw new Error("Unsupported CLI IR");
  if (
    !identifier.test(identity.name) ||
    typeof identity.name !== "string" ||
    typeof identity.version !== "string" ||
    !identity.version ||
    typeof identity.entrypoint !== "string" ||
    !identity.entrypoint
  ) {
    throw new Error("Invalid plugin identity");
  }
  const commands = [
    ...new Set(
      ir.entries
        .filter(
          (entry) =>
            entry.kind === "command" &&
            entry.confidence !== "ambiguous" &&
            typeof entry.name === "string" &&
            identifier.test(entry.name),
        )
        .map((entry) => entry.name),
    ),
  ]
    .sort()
    .map((name) => ({ name, delegated: true }));
  return {
    apiVersion: "orb.dev/v1",
    kind: "Plugin",
    name: identity.name,
    version: identity.version,
    entrypoint: identity.entrypoint,
    compatibility: { protocol: 1, orb: ">=0.9.0" },
    commands,
    extensions: {
      rootArgumentsDelegated: true,
      "orb.cliDiscovery": {
        version: 1,
        complete: false,
        entries: ir.entries.map(({ kind, name, valueType, confidence }) => ({
          kind,
          name,
          valueType,
          confidence,
        })),
      },
    },
  };
}
