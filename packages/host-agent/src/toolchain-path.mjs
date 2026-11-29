import { access, readdir } from "node:fs/promises";
import { join } from "node:path";

async function directoryExists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function miseBinDirectories(home) {
  const root = join(home, ".local", "share", "mise", "installs");
  let tools;
  try {
    tools = await readdir(root, { withFileTypes: true });
  } catch {
    return [];
  }

  const bins = [];
  for (const tool of tools) {
    if (!tool.isDirectory()) continue;
    const toolRoot = join(root, tool.name);
    let versions;
    try {
      versions = await readdir(toolRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const version of versions) {
      if (!version.isDirectory()) continue;
      const bin = join(toolRoot, version.name, "bin");
      if (await directoryExists(bin)) bins.push(bin);
    }
  }
  return bins.sort();
}

export async function resolveToolchainPath(
  basePath,
  home = "/home/rod",
) {
  const candidates = [
    join(home, ".local", "share", "mise", "shims"),
    ...(await miseBinDirectories(home)),
    join(home, ".cargo", "bin"),
    join(home, "go", "bin"),
    join(home, ".local", "share", "pnpm"),
    join(home, ".local", "bin"),
    join(home, ".nix-profile", "bin"),
    "/usr/local/go/bin",
    "/nix/var/nix/profiles/default/bin",
  ];

  const existing = [];
  for (const candidate of candidates) {
    if (await directoryExists(candidate)) existing.push(candidate);
  }

  const seen = new Set();
  return [...existing, ...String(basePath).split(":")]
    .filter(Boolean)
    .filter((entry) => {
      if (seen.has(entry)) return false;
      seen.add(entry);
      return true;
    })
    .join(":");
}
