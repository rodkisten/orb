import { selectors } from "./selector-registry.mjs";
import { normalizeDomContract } from "./dom-contract.mjs";
import { domFingerprint } from "./dom-fingerprint.mjs";
import { classifyEvidence } from "./confidence-engine.mjs";

export async function inspectSemanticDom(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });

  const counts = {};
  const entries = Object.entries(selectors);

  // Small batches avoid flooding the CDP transport.
  for (let offset = 0; offset < entries.length; offset += 6) {
    const batch = entries.slice(offset, offset + 6);

    await Promise.all(
      batch.map(async ([key, selector]) => {
        try {
          const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
            nodeId: root.nodeId,
            selector,
          });

          counts[key] = Array.isArray(nodeIds)
            ? Math.min(nodeIds.length, 1000)
            : null;
        } catch {
          counts[key] = null;
        }
      }),
    );
  }

  const contract = normalizeDomContract(counts);

  return {
    version: 1,
    fingerprint: domFingerprint(contract),
    contract,
    ...classifyEvidence(contract),
  };
}
