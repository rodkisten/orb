#!/usr/bin/env node
import {
  readFileSync,
  realpathSync,
  writeFileSync,
  renameSync,
  copyFileSync,
  constants,
  unlinkSync,
} from "node:fs";
import { resolve, dirname, relative, isAbsolute } from "node:path";
import { homedir } from "node:os";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";

// Default to a read-only preview. Applying requires explicit local approval.
const apply = process.argv.slice(2).includes("--apply");
const root = realpathSync(
  process.env.ORB_HOST_ROOT ?? resolve(homedir(), "code"),
);
const registry = realpathSync(
  process.env.ORB_HOST_PROJECTS ??
    resolve(homedir(), ".config/orb-host-agent/projects.json"),
);
const original = readFileSync(registry, "utf8");
const current = JSON.parse(original);
const example = JSON.parse(
  readFileSync(new URL("./projects.example.json", import.meta.url), "utf8"),
);
if (
  !current.projects ||
  typeof current.projects !== "object" ||
  Array.isArray(current.projects)
)
  throw new Error("Invalid registry");
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const added = [];
for (const [name, project] of Object.entries(example.projects)) {
  if (Object.hasOwn(current.projects, name)) continue;
  try {
    const directory = realpathSync(resolve(root, name));
    const rel = relative(root, directory);
    if (!rel || rel.startsWith("..") || isAbsolute(rel))
      throw new Error("Outside root");
    if (
      realpathSync(git(directory, "rev-parse", "--show-toplevel")) !== directory
    )
      throw new Error("Not checkout root");
    const remote = git(directory, "remote", "get-url", "origin");
    const allowed = [
      "https://github.com/",
      "git@github.com:",
      "ssh://git@github.com/",
    ].flatMap((prefix) => [
      prefix + project.repository,
      prefix + project.repository + ".git",
    ]);
    if (!allowed.includes(remote)) throw new Error("Origin mismatch");
    current.projects[name] = { ...project, directory };
    added.push(name);
    console.log("Eligible:", name);
  } catch {
    console.log("Skipped:", name, "(missing checkout or origin mismatch)");
  }
}
if (!apply || !added.length) {
  console.log(
    apply
      ? "No changes"
      : "Preview only; use --apply to register eligible projects",
  );
} else {
  const suffix = randomUUID();
  const temp = resolve(dirname(registry), ".projects-" + suffix);
  const backup = registry + ".backup-" + suffix;
  try {
    writeFileSync(temp, JSON.stringify(current, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
    if (readFileSync(registry, "utf8") !== original)
      throw new Error("Registry changed; retry");
    copyFileSync(registry, backup, constants.COPYFILE_EXCL);
    renameSync(temp, registry);
    console.log("Registered:", added.join(", "), "\nBackup:", backup);
  } finally {
    try {
      unlinkSync(temp);
    } catch {}
  }
}
