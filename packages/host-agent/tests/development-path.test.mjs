import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, delimiter } from "node:path";

import {
  developmentBinDirectories,
  prepareDevelopmentCommand,
} from "../src/development-path.mjs";

import { spawnCommand } from "../src/executor.mjs";

function fixture(t) {
  const root = mkdtempSync(join(process.cwd(), ".orb-dev-path-"));

  t.after(() =>
    rmSync(root, {
      recursive: true,
      force: true,
    }),
  );

  const cwd = join(root, "apps", "api");
  const rootBin = join(root, "node_modules", ".bin");
  const localBin = join(cwd, "node_modules", ".bin");

  mkdirSync(rootBin, { recursive: true });
  mkdirSync(localBin, { recursive: true });

  for (const [bin, value] of [
    [rootBin, "root"],
    [localBin, "local"],
  ]) {
    writeFileSync(join(bin, "oxlint"), `#!/bin/sh\nprintf '%s' '${value}'\n`, {
      mode: 0o755,
    });
  }

  return {
    root,
    cwd,
    rootBin,
    localBin,
    env: { PATH: "/usr/bin:/bin" },
  };
}

test("prefers nearest workspace binaries", (t) => {
  const f = fixture(t);

  assert.deepEqual(developmentBinDirectories(f.cwd, f.root), [
    f.localBin,
    f.rootBin,
  ]);

  const result = prepareDevelopmentCommand(["oxlint", "--version"], f);

  assert.equal(result.argv[0], join(f.localBin, "oxlint"));

  assert.equal(result.env.PATH.split(delimiter)[0], f.localBin);
});

test("executes a real local binary", async (t) => {
  const f = fixture(t);

  const prepared = prepareDevelopmentCommand(["oxlint", "--version"], f);

  const output = await spawnCommand(prepared.argv, {
    cwd: f.cwd,
    env: prepared.env,
    capture: true,
  });

  assert.equal(output, "local");
});

test("falls back to workspace root", (t) => {
  const f = fixture(t);

  rmSync(join(f.localBin, "oxlint"));

  const result = prepareDevelopmentCommand(["oxlint"], f);

  assert.equal(result.argv[0], join(f.rootBin, "oxlint"));
});

test("npm exec resolves installed tools without npm installation", async (t) => {
  const f = fixture(t);

  const result = prepareDevelopmentCommand(
    ["npm", "exec", "--", "oxlint", "--version"],
    f,
  );

  assert.deepEqual(result.argv, [join(f.localBin, "oxlint"), "--version"]);

  assert.equal(result.env.npm_config_offline, "true");
  assert.equal(result.env.npm_config_yes, "false");

  const output = await spawnCommand(result.argv, {
    cwd: f.cwd,
    env: result.env,
    capture: true,
  });

  assert.equal(output, "local");
});

test("npm exec fails explicitly for missing tools", (t) => {
  const f = fixture(t);

  assert.throws(
    () => prepareDevelopmentCommand(["npm", "exec", "--", "oxfmt"], f),
    /not installed/,
  );
});

test("rejects executable paths outside the project", (t) => {
  const f = fixture(t);

  assert.throws(
    () => prepareDevelopmentCommand(["../../../../bin/sh"], f),
    /outside project/,
  );
});

test("preserves package manager scripts", (t) => {
  const f = fixture(t);

  const argv = ["pnpm", "run", "lint", "--fix"];

  const result = prepareDevelopmentCommand(argv, f);

  assert.deepEqual(result.argv, argv);
});
