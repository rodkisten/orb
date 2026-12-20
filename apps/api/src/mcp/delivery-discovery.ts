import { z } from "zod";
import {
  provenanceTargetSchema,
  verifyProvenance,
  type ProvenanceTarget,
} from "./delivery-provenance";

const id = z.number().int().positive().safe();

export const discoverySchema = provenanceTargetSchema
  .omit({ deploy: true })
  .extend({
    workflow: provenanceTargetSchema.shape.deploy.shape.workflow,
  })
  .strict();

export type DiscoveryInput = z.infer<typeof discoverySchema>;

const workflowSchema = z.object({
  id,
  path: z.string(),
});

const runSchema = z.object({
  id,
  workflow_id: id,
  run_attempt: id,
  event: z.string(),
  repository: z.object({ full_name: z.string() }),
});

const inventorySchema = z.object({
  total_count: z.number().int().nonnegative(),
  workflow_runs: z.array(runSchema).max(100),
});

type Dependencies = {
  github: (path: string) => Promise<unknown>;
  artifact: (
    target: ProvenanceTarget,
  ) => Promise<
    | { confirmed: true; evidence: unknown }
    | { confirmed: false; reason: string }
  >;
};

export async function discoverDeployment(
  input: DiscoveryInput,
  deps: Dependencies,
) {
  const target = discoverySchema.parse(input);
  const pending = (reason: string) =>
    ({ state: "unconfirmed", reason }) as const;

  try {
    const workflow = workflowSchema.parse(
      await deps.github(
        `/actions/workflows/${encodeURIComponent(target.workflow)}`,
      ),
    );

    if (workflow.path !== `.github/workflows/${target.workflow}`)
      return pending("DEPLOY_WORKFLOW_MISMATCH");

    const inventory = inventorySchema.parse(
      await deps.github(
        `/actions/workflows/${workflow.id}/runs?event=workflow_run&per_page=100`,
      ),
    );

    const candidates = inventory.workflow_runs
      .filter(
        (run) =>
          run.workflow_id === workflow.id &&
          run.event === "workflow_run" &&
          run.repository.full_name.toLowerCase() ===
            target.repository.toLowerCase(),
      )
      .sort((a, b) => b.id - a.id || b.run_attempt - a.run_attempt);

    const matches: ProvenanceTarget[] = [];
    const seen = new Set<number>();

    for (const run of candidates.slice(0, 10)) {
      if (seen.has(run.id)) return pending("DEPLOY_DUPLICATE_RUN");

      seen.add(run.id);

      const { workflow: filename, ...source } = target;

      const identity: ProvenanceTarget = {
        ...source,
        deploy: {
          workflow: filename,
          runId: run.id,
          attempt: run.run_attempt,
        },
      };

      const artifact = await deps.artifact(identity);

      if (
        artifact.confirmed &&
        verifyProvenance(identity, artifact.evidence).confirmed
      ) {
        matches.push(identity);
      }

      if (matches.length > 1) return pending("DEPLOY_AMBIGUOUS_PROVENANCE");
    }

    if (matches.length === 1) {
      return {
        state: "discovered",
        target: matches[0],
        workflowId: workflow.id,
        searchComplete:
          inventory.total_count === inventory.workflow_runs.length &&
          candidates.length <= 10,
      } as const;
    }

    return pending(
      inventory.total_count > inventory.workflow_runs.length ||
        candidates.length > 10
        ? "DEPLOY_SEARCH_INCOMPLETE"
        : "DEPLOY_PROVENANCE_NOT_FOUND",
    );
  } catch {
    return pending("DEPLOY_DISCOVERY_UNAVAILABLE");
  }
}
