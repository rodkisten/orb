import test from "node:test";
import assert from "node:assert/strict";
import ts from "./legacy-compiler.mjs";
import { inspectCli } from "./cli-discovery.mjs";

test("tracks direct CLI calls and ignores unrelated arrays", () => {
  const result = inspectCli(
    ts,
    "cli.ts",
    `
    function run(args) {
      const alias = args;
      alias.includes("--verbose");
      if (args[0] === "--apply") {}
      const items = [];
      items.includes("--unrelated");
      function other(args) { args.includes("--shadow"); }
    }
    run(process.argv.slice(2));
  `,
  );
  const flags = result.evidence.filter(
    (item) => item.kind === "flag-candidate",
  );
  assert.deepEqual(
    flags.map((item) => item.name),
    ["--verbose", "--apply"],
  );
  assert.equal(result.safeToRewrite, false);
});

test("collects value and command candidates without asserting requiredness", () => {
  const result = inspectCli(
    ts,
    "cli.ts",
    `
    const args = process.argv.slice(2);
    const index = args.indexOf("--output");
    const output = args[index + 1];
    switch (args[0]) {
      case "build": break;
      case "watch": break;
    }
    const other = [];
    other[index + 1];
  `,
  );
  assert.deepEqual(
    result.evidence
      .filter((item) => item.kind === "flag-value-candidate")
      .map((item) => item.name),
    ["--output"],
  );
  assert.deepEqual(
    result.evidence
      .filter((item) => item.kind === "command-candidate")
      .map((item) => item.name),
    ["build", "watch"],
  );
  assert.equal(result.safeToRewrite, false);
});
