import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const components = ["api", "web", "host"];
export function affects(component, path) {
  if (/^(docs\/|.*\.md$)|(^|\/)(tests?|__tests__)\/|\.test\.[^/]+$/.test(path))
    return false;
  if (
    /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.github\/actions\/setup\/|\.github\/workflows\/deploy\.yml|scripts\/deploy-scope\.mjs)/.test(
      path,
    )
  )
    return true;
  if (component === "api")
    return /^(apps\/api\/|packages\/workflow-core\/|packages\/host-agent\/src\/exec-policy(?:[./]|$)|scripts\/(api-deploy|github-app-preflight))/.test(
      path,
    );
  if (component === "web")
    return /^(apps\/web\/|packages\/workflow-core\/)/.test(path);
  return /^(packages\/(host-agent|runner-core)\/|deploy\/host-agent\/|vps\/)/.test(
    path,
  );
}

function command(bin, args) {
  return execFileSync(bin, args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
}

function gh(endpoint) {
  return JSON.parse(command("gh", ["api", endpoint]));
}

export function resolveScope({ manual, message, changed }) {
  const explicit = components.filter((c) =>
    message.includes("[deploy:" + c + "]"),
  );
  if (manual) return components.filter((c) => manual === "all" || manual === c);
  if (message.includes("[deploy:all]")) return components;
  if (!message.includes("[deploy]")) return explicit;
  return components.filter((c) => explicit.includes(c) || changed(c));
}

function main() {
  const {
    GITHUB_REPOSITORY: repo,
    GITHUB_RUN_ID: runId,
    DEPLOY_SHA: sha,
    MANUAL_TARGET: manual,
    MESSAGE: message = "",
    GITHUB_OUTPUT: output,
  } = process.env;
  const baselines = new Map();
  function changed(component) {
    if (!baselines.size) {
      const runs = gh(
        "repos/" +
          repo +
          "/actions/workflows/deploy.yml/runs?branch=main&status=completed&per_page=100",
      ).workflow_runs;
      for (const run of runs) {
        if (String(run.id) === runId) continue;
        const jobs = gh(
          "repos/" + repo + "/actions/runs/" + run.id + "/jobs?per_page=100",
        ).jobs;
        for (const job of jobs) {
          if (
            components.includes(job.name) &&
            job.conclusion === "success" &&
            !baselines.has(job.name)
          )
            baselines.set(job.name, run.head_sha);
        }
        if (baselines.size === components.length) break;
      }
    }
    const base = baselines.get(component);
    if (!base) return true;
    try {
      const paths = command("git", [
        "diff",
        "--name-only",
        "-z",
        "--no-renames",
        base,
        sha,
      ]).split("\0");
      return paths.some((path) => affects(component, path));
    } catch {
      return true;
    }
  }
  const selected = resolveScope({ manual, message, changed });
  for (const c of components)
    appendFileSync(output, c + "=" + selected.includes(c) + "\n");
  appendFileSync(output, "target=" + selected.join(",") + "\n");
  console.log("Deployment scope:", selected.join(", ") || "none");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
