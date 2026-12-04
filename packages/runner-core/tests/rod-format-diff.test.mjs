import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmod,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { stageTrustedFormatter } from "../src/trusted-format.mjs";

const script = new URL("../src/rod-format-diff.mjs", import.meta.url);
function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" });
}
async function fixture() {
  // Runner /tmp is noexec; fake Prettier must run from the executable workspace.
  const cwd = await mkdtemp(join(process.cwd(), ".orb-format-test-"));
  git(cwd, "init", "-q");
  git(cwd, "config", "user.email", "dev@example.invalid");
  git(cwd, "config", "user.name", "Dev");
  const filename = join(cwd, "example.ts");
  await writeFile(filename, "const untouched = 1;\nconst value=1\n");
  git(cwd, "add", "example.ts");
  git(cwd, "commit", "-qm", "base");
  await writeFile(filename, "const untouched = 1;\nconst value= 1\n");
  git(cwd, "add", "example.ts");
  git(cwd, "commit", "-qm", "candidate");
  await writeFile(
    join(cwd, "package.json"),
    JSON.stringify({ devDependencies: { prettier: "3" } }),
  );
  const binDir = join(cwd, "node_modules", ".bin");
  await mkdir(binDir, { recursive: true });
  const prettier = join(binDir, "prettier");
  await writeFile(
    prettier,
    [
      "#!/usr/bin/env node",
      'const fs = require("node:fs");',
      'const text = fs.readFileSync(0, "utf8");',
      'process.stdout.write(text.replace("const untouched = 1;", "const untouched =  1;").replace("const value= 1", "const value = 1;"));',
    ].join("\n"),
  );
  await chmod(prettier, 0o755);
  return { cwd, filename };
}
test("central scoped algorithm formats only lines changed in the candidate commit", async () => {
  const { cwd, filename } = await fixture();
  try {
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [
      {
        path: "example.ts",
        content: "const untouched = 1;\nconst value = 1;\n",
      },
    ]);
    assert.equal(
      await readFile(filename, "utf8"),
      "const untouched = 1;\nconst value= 1\n",
    );
    assert.equal(
      git(cwd, "show", "HEAD:example.ts"),
      "const untouched = 1;\nconst value= 1\n",
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("ESLint refuses an atomic fix crossing protected lines", async () => {
  const { cwd, filename } = await fixture();
  try {
    await writeFile(
      join(cwd, "package.json"),
      JSON.stringify({ devDependencies: { eslint: "9" } }),
    );
    const bin = join(cwd, "node_modules/.bin/eslint");
    await writeFile(
      bin,
      [
        "#!/usr/bin/env node",
        'const fs = require("node:fs");',
        'if (!process.argv.includes("--fix-dry-run") || !process.argv.includes("layout")) process.exit(2);',
        'const input = fs.readFileSync(0,"utf8");',
        'console.log(JSON.stringify([{fatalErrorCount:0,output:input.replace("untouched = 1", "untouched = 9").replace("value= 1", "value = 2;")}]))',
      ].join("\n"),
    );
    await chmod(bin, 0o755);
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), []);
    assert.equal(
      await readFile(filename, "utf8"),
      "const untouched = 1;\nconst value= 1\n",
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("Biome stdin lint never requests unsafe fixes and preserves untouched lines", async () => {
  const { cwd, filename } = await fixture();
  try {
    await writeFile(
      join(cwd, "package.json"),
      JSON.stringify({ devDependencies: { "@biomejs/biome": "2" } }),
    );
    const bin = join(cwd, "node_modules/.bin/biome");
    await writeFile(
      bin,
      [
        "#!/usr/bin/env node",
        'const fs = require("node:fs");',
        'const input = fs.readFileSync(0,"utf8");',
        'if (process.argv.includes("--unsafe")) process.exit(2);',
        'process.stdout.write(process.argv.includes("lint") ? input.replace("untouched = 1","untouched = 9").replace("value= 1","value = 2;") : input);',
      ].join("\n"),
    );
    await chmod(bin, 0o755);
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), []);
    assert.equal(
      await readFile(filename, "utf8"),
      "const untouched = 1;\nconst value= 1\n",
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("Oxlint fixes are scoped and original workspace file is restored", async () => {
  const { cwd, filename } = await fixture();
  try {
    await writeFile(
      join(cwd, "package.json"),
      JSON.stringify({ devDependencies: { oxlint: "1" } }),
    );
    const bin = join(cwd, "node_modules/.bin/oxlint");
    await writeFile(
      bin,
      [
        "#!/usr/bin/env node",
        'const fs = require("node:fs");',
        'if (!process.argv.includes("--fix") || process.argv.includes("--fix-dangerously")) process.exit(2);',
        "const path = process.argv.at(-1);",
        'fs.writeFileSync(path,fs.readFileSync(path,"utf8").replace("untouched = 1","untouched = 9").replace("value= 1","value = 2;"));',
      ].join("\n"),
    );
    await chmod(bin, 0o755);
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), []);
    assert.equal(
      await readFile(filename, "utf8"),
      "const untouched = 1;\nconst value= 1\n",
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("formatter fails closed when there is no immutable candidate parent", async () => {
  const { cwd } = await fixture();
  try {
    git(cwd, "checkout", "-q", "HEAD^");
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.notEqual(run.status, 0);
    assert.equal(run.stdout, "");
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
test("generated lockfiles are never formatted automatically", async () => {
  const { cwd } = await fixture();
  try {
    await writeFile(join(cwd, "package-lock.json"), '{"lockfileVersion":3}');
    git(cwd, "add", "package-lock.json");
    git(cwd, "commit", "-qm", "change dependency lock");
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), []);
    assert.equal(
      await readFile(join(cwd, "package-lock.json"), "utf8"),
      '{"lockfileVersion":3}',
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});

test("trusted formatter staging cannot be replaced by repository files", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-trusted-format-"));
  try {
    await stageTrustedFormatter(root);
    assert.match(
      await readFile(
        join(root, ".orb-trusted-format", "format-diff.mjs"),
        "utf8",
      ),
      /selectAllowedFormatting/,
    );
    await assert.rejects(
      stageTrustedFormatter(root),
      /Reserved formatter directory/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("real Prettier formats a changed line without rewriting the workspace", async () => {
  const { cwd, filename } = await fixture();
  try {
    const bin = join(cwd, "node_modules", ".bin", "prettier");
    const cli = fileURLToPath(
      new URL(
        "../../../node_modules/prettier/bin/prettier.cjs",
        import.meta.url,
      ),
    );
    await writeFile(
      bin,
      "#!/usr/bin/env node\nimport(" + JSON.stringify(cli) + ");\n",
    );
    await chmod(bin, 0o755);
    await writeFile(filename, "const untouched=1;\nconst value= 2\n");
    git(cwd, "add", "example.ts");
    git(cwd, "commit", "-qm", "unformatted first line");
    await writeFile(filename, "const untouched=1;\nconst value= 3\n");
    git(cwd, "add", "example.ts");
    git(cwd, "commit", "-qm", "change value only");
    const run = spawnSync(process.execPath, [script.pathname], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [
      { path: "example.ts", content: "const untouched=1;\nconst value = 3;\n" },
    ]);
    assert.equal(
      await readFile(filename, "utf8"),
      "const untouched=1;\nconst value= 3\n",
    );
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
});
