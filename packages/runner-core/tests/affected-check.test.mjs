import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../src/affected-check.mjs", import.meta.url),
);
function fixture(t, { workspace = true, aggregate, alias = false } = {}) {
  const root = mkdtempSync(join(process.cwd(), ".orb-affected-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => writeFileSync(join(root, path), value);
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  write(
    "package.json",
    JSON.stringify({
      name: "root",
      scripts: { typecheck: aggregate ?? "pnpm -r --if-present typecheck" },
    }),
  );
  const inventory = [{ path: root }];
  if (workspace) {
    write("pnpm-workspace.yaml", "packages:\n  - packages/*\n");
    for (const [name, dependencies] of [
      ["core", {}],
      ["ui", { core: alias ? "workspace:../core" : "workspace:*" }],
      ["web", { ui: "workspace:*" }],
      ["other", {}],
    ]) {
      const path = join(root, "packages", name);
      mkdirSync(path, { recursive: true });
      writeFileSync(
        join(path, "package.json"),
        JSON.stringify({ name, dependencies }),
      );
      writeFileSync(join(path, "index.ts"), "export {};\n");
      inventory.push({ path });
    }
  }
  git("add", ".");
  git("commit", "-qm", "base");
  mkdirSync(join(root, "bin"));
  const capture = join(root, "invocation.json");
  const fake = join(root, "bin", "pnpm");
  writeFileSync(
    fake,
    "#!" +
      process.execPath +
      "\nconst fs = require('node:fs');\nconst args = process.argv.slice(2);\nif (args.includes('list')) { if (process.env.BROKEN_INVENTORY) process.exit(7); console.log(process.env.INVENTORY); } else { fs.writeFileSync(process.env.CAPTURE, JSON.stringify(args)); process.exit(Number(process.env.CHECK_EXIT || 0)); }\n",
    { mode: 0o755 },
  );
  return {
    change(path) {
      write(path, "// changed\n");
      git("add", path);
      git("commit", "-qm", "change");
    },
    run(extra = {}) {
      const result = spawnSync(process.execPath, [script, "typecheck"], {
        cwd: root,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: join(root, "bin") + ":" + process.env.PATH,
          INVENTORY: JSON.stringify(inventory),
          CAPTURE: capture,
          ...extra,
        },
      });
      assert.ifError(result.error);
      assert.ok(
        result.status === 0 || result.status === Number(extra.CHECK_EXIT),
        result.stderr || result.stdout || "CLI failed",
      );
      return {
        status: result.status,
        args: JSON.parse(readFileSync(capture, "utf8")),
        stderr: result.stderr,
      };
    },
  };
}
const offline = "--config.verify-deps-before-run=false";
const global = [
  offline,
  "-r",
  "--workspace-concurrency=1",
  "--if-present",
  "typecheck",
];

test("CLI runs transitive dependents and propagates compiler failures", (t) => {
  const f = fixture(t);
  f.change("packages/core/index.ts");
  const result = f.run({ CHECK_EXIT: "17" });
  assert.equal(result.status, 17);
  assert.deepEqual(result.args, [
    offline,
    "--fail-if-no-match",
    "--workspace-concurrency=1",
    "--filter",
    "core",
    "--filter",
    "ui",
    "--filter",
    "web",
    "--if-present",
    "typecheck",
  ]);
});
test("CLI falls back for shared changes and unavailable inventory", (t) => {
  const f = fixture(t);
  f.change("shared.ts");
  assert.deepEqual(f.run().args, global);
  f.change("packages/core/index.ts");
  assert.deepEqual(f.run({ BROKEN_INVENTORY: "1" }).args, global);
});
test("CLI preserves custom root scripts and standalone projects", (t) => {
  for (const options of [{ aggregate: "tsc -b" }, { workspace: false }]) {
    const f = fixture(t, options);
    f.change("shared.ts");
    assert.deepEqual(f.run().args, [offline, "run", "typecheck"]);
  }
});
test("CLI falls back for workspace aliases", (t) => {
  const f = fixture(t, { alias: true });
  f.change("packages/core/index.ts");
  assert.deepEqual(f.run().args, global);
});

test("real pnpm executes affected typecheck and test scripts only", (t) => {
  const root = mkdtempSync(join(process.cwd(), ".orb-pnpm-real-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.invalid");
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "fixture-root", private: true }),
  );
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    "packages:\n  - packages/*\n",
  );
  for (const [name, dependencies] of [
    ["core", {}],
    ["ui", { core: "workspace:*" }],
    ["web", { ui: "workspace:*" }],
    ["other", {}],
  ]) {
    const path = join(root, "packages", name);
    mkdirSync(path, { recursive: true });
    const command = "node -e \"console.log('ORB_EXEC_" + name + "')\"";
    writeFileSync(
      join(path, "package.json"),
      JSON.stringify({
        name,
        version: "1.0.0",
        dependencies,
        scripts: { typecheck: command, test: command },
      }),
    );
    writeFileSync(join(path, "index.ts"), "export {};\n");
  }
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(
    join(root, "packages/core/index.ts"),
    "export const changed = true;\n",
  );
  git("add", ".");
  git("commit", "-qm", "change");
  for (const task of ["typecheck", "test"]) {
    const result = spawnSync(process.execPath, [script, task], {
      cwd: root,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr + "\n" + result.stdout);
    assert.match(result.stderr, /affected: core, ui, web/);
    for (const name of ["core", "ui", "web"])
      assert.ok(result.stdout.includes("ORB_EXEC_" + name), result.stdout);
    assert.ok(!result.stdout.includes("ORB_EXEC_other"), result.stdout);
  }
});
