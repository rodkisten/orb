import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import { relative, resolve } from "node:path";
import { planAffectedWorkspaces } from "./affected-workspaces.mjs";

const offline = "--config.verify-deps-before-run=false";
const root = process.cwd();
const task = process.argv[2];
if (!["typecheck", "test"].includes(task))
  throw new Error("Unsupported affected check");
let args = [offline, "run", task];
try {
  if (existsSync("pnpm-workspace.yaml")) {
    args = [offline, "-r", "--workspace-concurrency=1", "--if-present", task];
    const rootManifest = JSON.parse(readFileSync("package.json", "utf8"));
    if (
      rootManifest.scripts?.[task] &&
      rootManifest.scripts[task] !== `pnpm -r --if-present ${task}`
    ) {
      args = [offline, "run", task];
      throw new Error("Root aggregate script cannot be scoped safely");
    }
    const run = (bin, argv) =>
      execFileSync(bin, argv, {
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
        timeout: 30000,
      });
    const paths = run("git", [
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      "HEAD^",
      "HEAD",
    ])
      .split("\0")
      .filter(Boolean);
    const inventory = JSON.parse(
      run("pnpm", [offline, "-r", "list", "--depth", "-1", "--json"]),
    );
    if (!Array.isArray(inventory) || inventory.length === 0)
      throw new Error("Empty inventory");
    const workspaces = inventory
      .filter((w) => resolve(w.path) !== root)
      .map((w) => {
        const path = relative(root, w.path);
        if (path.startsWith("..") || !path)
          throw new Error("Invalid workspace path");
        const manifest = JSON.parse(
          readFileSync(resolve(root, path, "package.json"), "utf8"),
        );
        const dependencies = {
          ...manifest.dependencies,
          ...manifest.devDependencies,
          ...manifest.peerDependencies,
          ...manifest.optionalDependencies,
        };
        if (
          Object.values(dependencies).some((v) =>
            /^(?:workspace:(?:\.\.?\/|[^*~^0-9])|link:|file:|npm:)/.test(v),
          )
        )
          throw new Error("Ambiguous dependency alias");
        return {
          name: manifest.name,
          path,
          dependencies: Object.keys(dependencies),
        };
      });
    const plan = planAffectedWorkspaces(workspaces, paths);
    if (
      plan.scope === "affected" &&
      plan.names.length &&
      plan.names.every((n) =>
        /^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]+$/.test(n),
      )
    ) {
      args = [
        offline,
        "--fail-if-no-match",
        "--workspace-concurrency=1",
        ...plan.names.flatMap((n) => ["--filter", n]),
        "--if-present",
        task,
      ];
      console.error("[orb-check] affected: " + plan.names.join(", "));
    } else console.error("[orb-check] global fallback");
  }
} catch {
  console.error("[orb-check] inventory unavailable; global fallback");
}
const result = spawnSync("pnpm", args, { stdio: "inherit" });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
