import {execFileSync, spawnSync} from "node:child_process";
import {readFileSync, existsSync} from "node:fs";
import {relative, resolve} from "node:path";
import {planAffectedWorkspaces} from "./affected-workspaces.mjs";

const offline = "--config.verify-deps-before-run=false";
const root = process.cwd();
const task = process.argv[2];
if (task !== "typecheck") throw new Error("Unsupported affected check");
let args = [offline, "-r", "--if-present", task];
try {
  if (existsSync("pnpm-workspace.yaml")) {
    const run = (bin, argv) => execFileSync(bin, argv, {encoding:"utf8",maxBuffer:8*1024*1024,timeout:30000});
    const paths = run("git",["diff","--no-renames","--name-only","-z","HEAD^","HEAD"]).split("\0").filter(Boolean);
    const inventory = JSON.parse(run("pnpm",[offline,"-r","list","--depth","-1","--json"]));
    const workspaces = inventory.filter(w => resolve(w.path) !== root).map(w => {
      const path = relative(root, w.path);
      if (path.startsWith("..") || !path) throw new Error("Invalid workspace path");
      const manifest = JSON.parse(readFileSync(resolve(root,path,"package.json"),"utf8"));
      return {name:manifest.name,path,dependencies:Object.keys({...manifest.dependencies,...manifest.devDependencies,...manifest.peerDependencies,...manifest.optionalDependencies})};
    });
    const plan = planAffectedWorkspaces(workspaces,paths);
    if (plan.scope === "affected" && plan.names.length && plan.names.every(n => /^(?:@[a-zA-Z0-9_.-]+\/)?[a-zA-Z0-9_.-]+$/.test(n))) {
      args = [offline,...plan.names.flatMap(n => ["--filter",n]),"--if-present",task];
      console.error("[orb-check] affected: "+plan.names.join(", "));
    } else console.error("[orb-check] global fallback");
  }
} catch {
  console.error("[orb-check] inventory unavailable; global fallback");
}
const result = spawnSync("pnpm",args,{stdio:"inherit"});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
