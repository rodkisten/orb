import { z } from "zod";
import { observeCi, ciTargetSchema } from "./mcp/delivery-ci";
import { discoverDeployment } from "./mcp/delivery-discovery";
import { verifyDeployment } from "./mcp/delivery-verification";
import { readDeploymentArtifact } from "./mcp/delivery-artifact";
import { githubToken } from "./github-auth";
import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./mcp/github-client";
import { boundedJson } from "./mcp/worktree-commit";
import { operationDigest } from "./mcp/commit-journal";
import type { McpEnv } from "./mcp/shared";

const workflow = ciTargetSchema.shape.workflow;
const policySchema = z
  .object({
    repository: z.literal("rodkisten/orb"),
    branch: ciTargetSchema.shape.branch.refine(
      (branch) => branch !== "main" && branch !== "master",
    ),
    ciWorkflow: workflow,
    deployWorkflow: workflow,
    requiredJobs: z.array(z.string().min(1).max(200)).min(1).max(20),
  })
  .strict()
  .refine(
    (policy) =>
      new Set(policy.requiredJobs).size === policy.requiredJobs.length,
  );

type Policy = z.infer<typeof policySchema>;

export async function flowDeliveryPolicy(
  raw: string | undefined,
  repository: string,
  branch: string,
) {
  if (!raw || raw.length > 8192) return null;

  try {
    const policy = policySchema.parse(JSON.parse(raw));

    if (
      repository.toLowerCase() !== policy.repository ||
      branch !== policy.branch
    )
      return null;

    return {
      policy,
      digest: await operationDigest(["flow-delivery-v1", policy]),
    };
  } catch {
    return null;
  }
}

type Dependencies = Parameters<typeof verifyDeployment>[1];

export async function observeFlowDelivery(
  policy: Policy,
  sha: string,
  deps: Dependencies,
) {
  const ci = await observeCi(
    {
      repository: policy.repository,
      branch: policy.branch,
      workflow: policy.ciWorkflow,
      sha,
    },
    deps.github,
  );

  if (ci.state !== "succeeded")
    return { state: ci.state === "failed" ? "failed" : "pending" } as const;

  const discovered = await discoverDeployment(
    {
      repository: policy.repository,
      branch: policy.branch,
      sha,
      ci: {
        workflowId: ci.evidence.workflowId,
        runId: ci.evidence.runId,
        attempt: ci.evidence.attempt,
      },
      workflow: policy.deployWorkflow,
    },
    deps,
  );

  if (discovered.state !== "discovered" || !discovered.searchComplete)
    return { state: "pending" } as const;

  const result = await verifyDeployment(
    { ...discovered.target, requiredJobs: policy.requiredJobs },
    deps,
  );

  if (result.state === "succeeded")
    return { state: "confirmed", sha: result.runtime.releaseSha } as const;

  return { state: result.state === "failed" ? "failed" : "pending" } as const;
}

// Observation only: no dispatch, no ref mutation, no deployment or rollback command.
export async function verifyFlowDelivery(
  env: McpEnv,
  policy: Policy,
  sha: string,
) {
  const token = await githubToken(env);

  return observeFlowDelivery(policy, sha, {
    github: async (path) => {
      const response = await githubFetch(
        githubRepositoryUrl(policy.repository) + path,
        {
          headers: githubHeaders(token),
          signal: githubTimeout(8000),
        },
      );

      if (!response.ok) throw new Error("FLOW_DELIVERY_UNAVAILABLE");

      return boundedJson(response);
    },
    artifact: (target) => readDeploymentArtifact(target, token),
    runtime: async () => {
      const response = await fetch("https://api.orb.migos.club/v1/health", {
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
        headers: { accept: "application/json", "cache-control": "no-cache" },
      });

      if (!response.ok) throw new Error("FLOW_DELIVERY_UNAVAILABLE");

      return boundedJson(response);
    },
  });
}
