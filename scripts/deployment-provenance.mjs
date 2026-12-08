import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const validSha = (value) =>
  typeof value === "string" && /^[a-f0-9]{40}$/.test(value);

function positiveId(value) {
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error("INVALID_RUN_ID");
  }

  const text = String(value);
  const id = Number(text);

  if (!/^[1-9][0-9]*$/.test(text) || !Number.isSafeInteger(id)) {
    throw new Error("INVALID_RUN_ID");
  }

  return id;
}

export function createDeploymentProvenance(env, event, checkoutSha) {
  const repository = env.GITHUB_REPOSITORY;

  if (
    typeof repository !== "string" ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)
  ) {
    throw new Error("INVALID_REPOSITORY");
  }

  if (!validSha(env.DEPLOY_SHA) || checkoutSha !== env.DEPLOY_SHA) {
    throw new Error("DEPLOY_SHA_MISMATCH");
  }

  if (env.GITHUB_EVENT_NAME !== "workflow_run") {
    throw new Error("UNSUPPORTED_DEPLOY_EVENT");
  }

  const source = event.workflow_run;

  if (
    !source ||
    source.event !== "push" ||
    source.conclusion !== "success" ||
    source.status !== "completed" ||
    source.head_sha !== checkoutSha ||
    source.head_branch !== "main" ||
    source.head_repository?.full_name?.toLowerCase() !==
      repository.toLowerCase() ||
    event.repository?.full_name?.toLowerCase() !== repository.toLowerCase()
  ) {
    throw new Error("INVALID_SOURCE_CI");
  }

  return {
    version: 1,
    repository: repository.toLowerCase(),
    sha: checkoutSha,
    branch: source.head_branch,
    ci: {
      workflowId: positiveId(source.workflow_id),
      runId: positiveId(source.id),
      attempt: positiveId(source.run_attempt),
    },
    deploy: {
      workflow: "deploy.yml",
      runId: positiveId(env.GITHUB_RUN_ID),
      attempt: positiveId(env.GITHUB_RUN_ATTEMPT),
    },
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));

  const provenance = createDeploymentProvenance(
    process.env,
    event,
    process.argv[2],
  );

  writeFileSync(
    "deployment-provenance.json",
    JSON.stringify(provenance, null, 2) + "\n",
    {
      flag: "wx",
    },
  );

  console.log(JSON.stringify(provenance));
}
