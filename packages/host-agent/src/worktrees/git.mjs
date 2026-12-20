import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);

export async function git(directory, args) {
  const { stdout } = await exec(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "submodule.recurse=false",
      "-C",
      directory,
      ...args,
    ],
    {
      timeout: 30000,
      maxBuffer: 4 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: "C.UTF-8",
        GIT_TERMINAL_PROMPT: "0",
        GIT_OPTIONAL_LOCKS: "0",
      },
    },
  );

  return stdout;
}

export function assertSha(sha) {
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("INVALID_BASE_SHA");
}

export function assertBranch(branch) {
  if (
    typeof branch !== "string" ||
    !/^[A-Za-z0-9_][A-Za-z0-9_./-]{0,199}$/.test(branch) ||
    branch.includes("..") ||
    branch.includes("//") ||
    branch.endsWith("/") ||
    branch.endsWith(".")
  )
    throw new Error("INVALID_BRANCH");
}

export function normalizeOrigin(origin) {
  return String(origin)
    .trim()
    .replace(/^git@github\.com:/, "")
    .replace(/^https:\/\/github\.com\//, "")
    .replace(/\.git$/, "")
    .toLowerCase();
}
