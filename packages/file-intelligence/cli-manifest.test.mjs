import test from "node:test";
import assert from "node:assert/strict";
import { generateCliManifest } from "./cli-manifest.mjs";
import { buildCliIR } from "./cli-ir.mjs";

test("preserves unscoped evidence without enforcing guessed arguments", () => {
  const ir = buildCliIR({
    path: "cli.ts",
    warnings: [],
    evidence: [
      {
        kind: "command-candidate",
        name: "build",
        valueType: "unknown",
        evidence: [],
      },
      {
        kind: "flag-value-candidate",
        name: "--output",
        valueType: "string",
        evidence: [],
      },
      {
        kind: "native-option",
        name: "--output",
        valueType: "boolean",
        evidence: [],
      },
    ],
  });
  const manifest = generateCliManifest(ir, {
    name: "example",
    version: "1.0.0",
    entrypoint: "bin/example",
  });
  assert.deepEqual(manifest.commands, [{ name: "build", delegated: true }]);
  assert.equal(manifest.extensions.rootArgumentsDelegated, true);
  const option = manifest.extensions["orb.cliDiscovery"].entries.find(
    (entry) => entry.kind === "option",
  );
  assert.equal(option.confidence, "ambiguous");
  assert.equal(option.valueType, "unknown");
  assert.throws(() =>
    generateCliManifest(ir, {
      name: "../bad",
      version: "1",
      entrypoint: "bin",
    }),
  );
});
