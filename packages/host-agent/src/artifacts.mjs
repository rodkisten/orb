import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function copyPath(source, destination) {
  await mkdir(dirname(destination), { recursive: true });
  await cp(source, destination, { recursive: true, force: true });
}

async function copyNodeArtifacts(project, releaseDir, copied) {
  let manifest;
  try {
    manifest = JSON.parse(
      await readFile(join(project.directory, "package.json"), "utf8"),
    );
  } catch {
    return;
  }

  const candidates = new Set(project.artifacts);
  for (const name of ["dist", "build", ".output"]) {
    if (await exists(join(project.directory, name))) candidates.add(name);
  }
  for (const relative of candidates) {
    const source = join(project.directory, relative);
    if (!(await exists(source))) continue;
    const destination = join(releaseDir, "artifacts", relative);
    await copyPath(source, destination);
    copied.push(destination);
  }

  const bins =
    typeof manifest.bin === "string"
      ? { [manifest.name ?? project.name]: manifest.bin }
      : (manifest.bin ?? {});
  for (const [name, relative] of Object.entries(bins)) {
    const source = join(project.directory, String(relative));
    if (!(await exists(source))) continue;
    const destination = join(releaseDir, "bin", basename(name));
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { force: true });
    await chmod(destination, 0o755);
    copied.push(destination);
  }
}

async function copyRustBinaries(project, releaseDir, copied) {
  const target = join(project.directory, "target", "release");
  if (!(await exists(target))) return;
  for (const entry of await readdir(target, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const source = join(target, entry.name);
    const stat = await lstat(source);
    if (!(stat.mode & 0o111)) continue;
    const destination = join(releaseDir, "bin", entry.name);
    await mkdir(dirname(destination), { recursive: true });
    await cp(source, destination, { force: true });
    await chmod(destination, 0o755);
    copied.push(destination);
  }
}

export async function materializeGoBinaries(project, releaseDir, run) {
  const copied = [];
  const cmd = join(project.directory, "cmd");
  if (await exists(cmd)) {
    for (const entry of await readdir(cmd, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const destination = join(releaseDir, "bin", entry.name);
      await mkdir(dirname(destination), { recursive: true });
      await run(["go", "build", "-o", destination, "./cmd/" + entry.name], {
        name: "go:binary:" + entry.name,
      });
      copied.push(destination);
    }
  }
  return copied;
}

export async function publishRelease({
  project,
  sha,
  dataDirectory,
  context,
  run,
}) {
  const root = join(dataDirectory, "releases", project.name);
  const releaseDir = join(root, sha);
  await rm(releaseDir, { recursive: true, force: true });
  await mkdir(releaseDir, { recursive: true, mode: 0o700 });
  const copied = [];
  await copyNodeArtifacts(project, releaseDir, copied);
  if (context.cargo) await copyRustBinaries(project, releaseDir, copied);
  if (context.go)
    copied.push(...(await materializeGoBinaries(project, releaseDir, run)));

  const temporary = join(root, ".current-" + process.pid + "-" + Date.now());
  await rm(temporary, { force: true });
  await symlink(releaseDir, temporary);
  await rename(temporary, join(root, "current"));
  return { releaseDir, artifacts: copied };
}
