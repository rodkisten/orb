import { advanceDeployment } from "./delivery-deployment-progress";
import { readDeploymentArtifact } from "./delivery-artifact";
import {
  DeliveryPlanStore,
  deliveryPlanSchema,
  publicationInput,
} from "./delivery-plan";
import { DeliveryCiJournal } from "./delivery-ci-journal";
import { advanceDeliveryCi } from "./delivery-progress";
import { githubToken } from "../github-auth";
import {
  githubFetch,
  githubHeaders,
  githubRepositoryUrl,
  githubTimeout,
} from "./github-client";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DeliveryJournal } from "./delivery-journal";
import { DeliveryCoordinator } from "./delivery-coordinator";
import { isDeliveryTerminal } from "./delivery-state";
import { boundedJson, createWorktreeCommitHandler } from "./worktree-commit";
import { worktreeCommitSchema } from "./worktree-publication";
import {
  annotations,
  writeAnnotations,
  repository,
  repositoryAllowed,
  reply,
  type McpEnv,
} from "./shared";

export const deliveryStatusSchema = z
  .object({
    repository,
    operationId: worktreeCommitSchema.shape.operationId,
  })
  .strict();

export function deliveryError(error: unknown) {
  const message = error instanceof Error ? error.message : "";

  return /^DELIVERY_[A-Z0-9_]{1,80}$/.test(message)
    ? message
    : "DELIVERY_UNAVAILABLE";
}

export function registerDelivery(server: McpServer, env: McpEnv) {
  const db = (
    env as McpEnv & {
      ORB_DB?: D1Database;
    }
  ).ORB_DB;

  const journal = db ? new DeliveryJournal(db) : null;

  const plans = db ? new DeliveryPlanStore(db) : null;
  const ci = db ? new DeliveryCiJournal(db) : null;

  async function advance(input: unknown, resume: boolean) {
    const parsed = resume
      ? deliveryStatusSchema.safeParse(input)
      : deliveryPlanSchema.safeParse(input);

    if (!parsed.success)
      return reply({ error: "INVALID_DELIVERY_INPUT" }, true);

    const body = parsed.data;

    if (!repositoryAllowed(env, body.repository))
      return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);

    if (!journal || !plans || !ci)
      return reply({ error: "DELIVERY_UNCONFIGURED" }, true);

    try {
      const plan = resume
        ? await plans.get(body.repository, body.operationId)
        : await plans.save(deliveryPlanSchema.parse(input));

      if (!plan) return reply({ error: "DELIVERY_PLAN_NOT_FOUND" }, true);

      if (
        plan.deployment.mode === "deploy" &&
        (plan.repository.toLowerCase() !== "rodkisten/orb" ||
          plan.ci.branch !== "main" ||
          plan.deployment.workflow !== "deploy.yml")
      ) {
        return reply({ error: "DELIVERY_RUNTIME_UNSUPPORTED" }, true);
      }

      const coordinator = new DeliveryCoordinator(
        journal,
        createWorktreeCommitHandler(env, plan.ci.branch),
      );

      const result = await coordinator.advance(publicationInput(plan));

      let delivery = result.delivery;
      let ciEvidence: unknown = null;

      if (
        delivery &&
        ["published", "ci_pending", "ci_running"].includes(delivery.state)
      ) {
        let token: string | undefined;

        const progress = await advanceDeliveryCi(
          journal,
          ci,
          plan,
          async (path) => {
            token ??= await githubToken(env);

            const response = await githubFetch(
              githubRepositoryUrl(plan.repository) + path,
              {
                headers: githubHeaders(token),
                signal: githubTimeout(8000),
              },
            );

            if (!response.ok) throw new Error("DELIVERY_CI_UNAVAILABLE");

            return boundedJson(response);
          },
        );

        delivery = progress.delivery;
        ciEvidence = progress.observation;
      }

      let deploymentEvidence: unknown = null;

      if (
        db &&
        delivery &&
        [
          "ci_succeeded",
          "deploy_pending",
          "deploy_running",
          "verifying",
        ].includes(delivery.state)
      ) {
        let token: string | undefined;

        const progress = await advanceDeployment(db, journal, ci, plan, {
          github: async (path) => {
            token ??= await githubToken(env);

            const response = await githubFetch(
              githubRepositoryUrl(plan.repository) + path,
              {
                headers: githubHeaders(token),
                signal: githubTimeout(8000),
              },
            );

            if (!response.ok) {
              throw new Error("DELIVERY_GITHUB_UNAVAILABLE");
            }

            return boundedJson(response);
          },
          artifact: async (target) => {
            token ??= await githubToken(env);
            return readDeploymentArtifact(target, token);
          },
          runtime: async () => {
            const response = await fetch(
              "https://api.orb.migos.club/v1/health",
              {
                redirect: "manual",
                signal: AbortSignal.timeout(6000),
                headers: {
                  accept: "application/json",
                  "cache-control": "no-cache",
                },
              },
            );

            if (!response.ok) {
              throw new Error("DELIVERY_RUNTIME_UNAVAILABLE");
            }

            return boundedJson(response);
          },
        });

        delivery = progress.delivery;
        deploymentEvidence = progress.verification;
      }

      const terminal = delivery ? isDeliveryTerminal(delivery.state) : false;

      return reply(
        {
          ...result,
          delivery,
          ci: ciEvidence,
          deployment: deploymentEvidence,
          terminal,
          resumeRequired: !terminal,
          publicationConfirmed: Boolean(delivery?.commit_sha),
        },
        delivery?.state === "failed",
      );
    } catch (error) {
      return reply(
        {
          error: deliveryError(error),
          outcomeConfirmed: false,
        },
        true,
      );
    }
  }

  server.registerTool(
    "delivery_start",
    {
      description:
        "Start persistent delivery from an immutable worktree snapshot. Persists the publication inputs and required CI target before publishing. Publication is not CI or deployment success.",
      inputSchema: deliveryPlanSchema.shape,
      annotations: writeAnnotations,
    },
    async (input: unknown) => advance(input, false),
  );

  server.registerTool(
    "delivery_resume",
    {
      description:
        "Resume publication, CI and deployment verification using the stored immutable plan. Requires only repository and operationId.",
      inputSchema: deliveryStatusSchema.shape,
      annotations: writeAnnotations,
    },
    async (input: unknown) => advance(input, true),
  );

  server.registerTool(
    "delivery_status",
    {
      description:
        "Read persistent delivery state without advancing it or triggering external mutations.",
      inputSchema: deliveryStatusSchema.shape,
      annotations,
    },
    async (input: unknown) => {
      const parsed = deliveryStatusSchema.safeParse(input);

      if (!parsed.success)
        return reply({ error: "INVALID_DELIVERY_INPUT" }, true);

      const body = parsed.data;

      if (!repositoryAllowed(env, body.repository))
        return reply({ error: "REPOSITORY_NOT_ALLOWED" }, true);

      if (!journal) return reply({ error: "DELIVERY_UNCONFIGURED" }, true);

      try {
        const delivery = await journal.get(body.operationId, body.repository);

        if (!delivery) return reply({ error: "DELIVERY_NOT_FOUND" }, true);

        return reply({
          delivery,
          terminal: isDeliveryTerminal(delivery.state),
          publicationConfirmed: delivery.commit_sha !== null,
        });
      } catch (error) {
        return reply({ error: deliveryError(error) }, true);
      }
    },
  );
}
