import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import { inspectCli } from "./cli-discovery.mjs";

test("tracks direct CLI calls and ignores unrelated arrays", () => {
  const result = inspectCli(ts, "cli.ts", `
    function run(args) {
      const alias = args;
      alias.includes("--verbose");
      if (args[0] === "--apply") {}
      const items = [];
      items.includes("--unrelated");
      function other(args) { args.includes("--shadow"); }
    }
    run(process.argv.slice(2));
  `);
  const flags = result.evidence.filter(item => item.kind === "flag-candidate");
  assert.deepEqual(flags.map(item => item.name), ["--verbose", "--apply"]);
  assert.equal(result.safeToRewrite, false);
});
