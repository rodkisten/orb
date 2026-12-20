import { createHash } from "node:crypto";
import { structuralSignature } from "./dom-contract.mjs";

export function domFingerprint(contract) {
  return createHash("sha256")
    .update(JSON.stringify(structuralSignature(contract)))
    .digest("hex");
}

export function compareDomContracts(before, after) {
  const previous = structuralSignature(before);
  const current = structuralSignature(after);

  const changes = [];

  for (const key of Object.keys(current.markers)) {
    const from = previous.markers[key];
    const to = current.markers[key];

    if (from === to) continue;

    changes.push({
      marker: key,
      kind:
        from === null || to === null
          ? "availability-changed"
          : to
            ? "marker-observed"
            : "marker-not-observed",
    });
  }

  return {
    version: 1,
    changed: changes.length > 0,
    changes,
  };
}
