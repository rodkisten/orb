import { z } from "zod";
import { repositoryAllowed, reply, type McpEnv } from "./shared";
import { worktreeSchemas } from "./worktree-schemas";
import { ReconciliationJournal } from "./reconciliation-journal";
import { reconciliationAttemptId } from "./reconciliation-identity";
import { advanceReconciliation } from "./reconciliation-step";
import { boundedJson } from "./worktree-commit";
import {
  requestService,
  type ServiceCredentials,
} from "../../../../core/transport/service-http";

export const reconciliationStepSchema = worktreeSchemas.reconcile
  .extend({
    branch: z.string().min(1).max(200),
  })
  .strict();

const materializationSchema = z.object({
  status: z.string(),
  sourceId: z.string().uuid(),
  remoteSha: z.string(),
  candidateId: z.string().uuid().optional(),
  fingerprint: z.string().optional(),
});

const gateSchema = z.object({
  status: z.string(),
  fingerprint: z.string(),
  validated: z.boolean().optional(),
});

export function createReconciliationStepHandler(
  env: McpEnv,
  credentials: ServiceCredentials,
) {
  return async (input: unknown) => {
    const parsed = reconciliationStepSchema.safeParse(input);
    if (!parsed.success)
      return reply({ error: "INVALID_WORKTREE_INPUT" }, true);
    const value = parsed.data;
    if (!repositoryAllowed(env, value.repository))
      return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);
    const db = (env as McpEnv & { ORB_DB?: D1Database }).ORB_DB;
    if (!db || !credentials.url || !credentials.token)
      return reply({ error: "RECONCILIATION_UNCONFIGURED" }, true);

    const journal = new ReconciliationJournal(db);
    const key = await reconciliationAttemptId(value);
    try {
      const row = await journal.claim({
        operation_key: key,
        parent_key:
          value.repository.toLowerCase() +
          ":" +
          value.branch +
          ":" +
          value.operationId,
        source_id: value.id,
        source_fingerprint: value.fingerprint,
        remote_sha: value.remoteSha,
      });
      const call = async (operation: string, body: object, timeout: number) => {
        const response = await requestService(
          credentials,
          "/worktrees/" + operation,
          { repository: value.repository, ...body },
          timeout,
        );
        if (!response || !response.ok)
          throw new Error("RECONCILIATION_HOST_FAILURE");
        const envelope = await boundedJson(response);
        if (
          envelope.repository !== value.repository ||
          envelope.operation !== operation
        )
          throw new Error("RECONCILIATION_INVALID_RESPONSE");
        return envelope.result;
      };
      const next = await advanceReconciliation(
        journal,
        row,
        async () =>
          materializationSchema.parse(
            await call(
              "reconcile",
              {
                id: value.id,
                fingerprint: value.fingerprint,
                remoteSha: value.remoteSha,
                operationId: key,
              },
              30000,
            ),
          ),
        async (id, fingerprint, recipe) =>
          gateSchema.parse(
            await call(
              "run",
              {
                id,
                fingerprint,
                recipe,
              },
              150000,
            ),
          ),
      );
      return reply({ attempt: next, publicationAttempted: false });
    } catch {
      return reply(
        {
          error: "RECONCILIATION_STEP_UNCONFIRMED",
          operationId: key,
          publicationAttempted: false,
          hint: "Retry the identical step input.",
        },
        true,
      );
    }
  };
}
