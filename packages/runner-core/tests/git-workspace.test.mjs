import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import { materializeGitWorkspace } from "../src/git-checkout.mjs";

const exec = promisify(execFile);

async function git(cwd, args) {
  return exec("/usr/bin/git", args, {
    cwd,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    },
  });
}

test("materializes a clean credential-free shallow Git workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-runner-git-workspace-"));
  const source = join(root, "source");
  const bare = join(root, "source.git");
  const context = join(root, "context");

  try {
    await mkdir(source);
    await git(source, ["init", "--quiet"]);
    await git(source, ["config", "user.name", "Orb Test"]);
    await git(source, ["config", "user.email", "orb@example.invalid"]);

    const packageJson =
      JSON.stringify(
        {
          name: "fixture",
          private: true,
          packageManager: "pnpm@12.22.0",
        },
        null,
        2,
      ) + "\n";
    const sourceText = "export const value = 42;\n";

    await writeFile(join(source, "package.json"), packageJson);
    await writeFile(join(source, "index.js"), sourceText);
    await git(source, ["add", "package.json", "index.js"]);
    await git(source, ["commit", "--quiet", "-m", "fixture"]);

    const { stdout } = await git(source, ["rev-parse", "HEAD"]);
    const sha = stdout.trim();

    await exec("/usr/bin/git", ["clone", "--bare", source, bare], {
      env: { PATH: "/usr/bin:/bin", HOME: root },
    });

    await mkdir(context);
    await writeFile(join(context, "package.json"), packageJson);
    await writeFile(join(context, "index.js"), sourceText);

    const env = {
      PATH: "/usr/bin:/bin",
      HOME: root,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    };

    await materializeGitWorkspace({
      repository: "rodkisten/example",
      sha,
      gitDir: bare,
      context,
      env,
    });

    assert.equal(
      (await git(context, ["rev-parse", "HEAD"])).stdout.trim(),
      sha,
    );
    assert.equal((await git(context, ["status", "--porcelain"])).stdout, "");
    assert.equal(
      (await git(context, ["remote", "get-url", "origin"])).stdout.trim(),
      "https://github.com/rodkisten/example.git",
    );

    const config = await readFile(join(context, ".git", "config"), "utf8");
    assert.doesNotMatch(config, /Authorization|x-access-token|extraheader/i);
    assert.equal(config.includes(bare), false);
    await assert.rejects(readFile(join(context, ".git", "FETCH_HEAD")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
