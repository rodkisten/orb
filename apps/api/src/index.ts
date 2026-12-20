import { handleRuntime, type RuntimeBindings } from "./runtime/api";
import { releaseIdentity } from "./release-identity";
import { readRunner } from "./runner-read";
import { listPreviews, updatePreview } from "./previews/registry";
import { serveDispatchMcp } from "./mcp/server";
import { mcpDocs, mcpOpenApi } from "./mcp/openapi";
import { restToolResponse } from "./mcp/rest-response";
import { createFileIntelligence } from "./mcp/file-intelligence";
import { filePathIndex } from "./file-path-index";
import { dispatchWorkflow } from "./github-dispatch";
import type { JardimBindings } from "./jardim";
import { processDelivery, replayDelivery } from "./delivery";
import { GitHubGateway, gatewayMetrics } from "./github-gateway";
import { Elysia, t } from "elysia";
import { openapi } from "@elysia/openapi";
import { authorized, eventSchema } from "./events";
import { handleGitHubWebhook } from "./github-webhook";
import { accessIdentity } from "./access-auth";
import { handleFlowCommit } from "./flow-commit";
import { workflowSource, validateWorkflow } from "./workflow-builder";
import {
  inspectWorkflow,
  parseWorkflow,
  replaceScalar,
  editJobNeeds,
  editWorkflow,
} from "@orb/workflow-core";
import { repositoryRead, GatewayError } from "./repository-read";
import { githubToken, githubAuthMode } from "./github-auth";
import { readPrFailure } from "./github-pr-ci";
import { ciPage } from "./github-pr-ci-page";
import { readStepLog } from "./github-ci-log";
import {
  markReceived,
  markQueued,
  persistEvent,
  recoverOutbox,
} from "./storage";

type Bindings = RuntimeBindings &
  JardimBindings & {
    ORB_RUNNER_URL?: string;
    ORB_RUNNER_TOKEN?: string;
    ORB_RUNNER_ACCESS_ID?: string;
    ORB_RUNNER_ACCESS_SECRET?: string;
    ORB_INGEST_TOKEN?: string;
    ORB_DISPATCH_TOKEN?: string;
    ORB_WEBHOOK_SECRET?: string;
    ORB_GITHUB_APP_ID?: string;
    ORB_GITHUB_APP_INSTALLATION_ID?: string;
    ORB_GITHUB_APP_PRIVATE_KEY?: string;
    ORB_CI_READ_TOKEN?: string;
    ORB_CI_REPOSITORIES?: string;
    CF_ACCESS_TEAM_DOMAIN?: string;
    CF_ACCESS_AUD?: string;
    CF_ACCESS_MCP_AUD?: string;
    CF_ACCESS_FLOW_AUD?: string;
    ORB_FLOW_API_TOKEN?: string;
    ORB_PREVIEW_TOKEN?: string;
    ORB_DB: D1Database;
    ORB_EVENTS: Queue<{ eventId: string }>;
  };

const repositoryParams = t.Object({
  owner: t.String({ pattern: "^[A-Za-z0-9-]{1,39}$" }),
  repo: t.String({ pattern: "^[A-Za-z0-9_.-]{1,100}$" }),
});
const paginationQuery = t.Object({
  page: t.Optional(t.Numeric({ minimum: 1, maximum: 1000, multipleOf: 1 })),
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100, multipleOf: 1 })),
});
async function equalDispatchToken(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all(
    [a, b].map((v) => crypto.subtle.digest("SHA-256", encoder.encode(v))),
  );
  const x = new Uint8Array(left),
    y = new Uint8Array(right);
  let difference = 0;
  for (let i = 0; i < x.length; i++) difference |= x[i]! ^ y[i]!;
  return difference === 0;
}

function createApp(env: Bindings) {
  return new Elysia({ prefix: "/v1", aot: false })
    .use(
      openapi({
        path: "/openapi",
        documentation: {
          info: {
            title: "orb API",
            version: "0.2.0",
            description: "Event ingestion and automation platform",
          },
          tags: [
            { name: "System", description: "Service status" },
            { name: "Events", description: "Authenticated event ingestion" },
          ],
        },
      }),
    )
    .get(
      "/jobs/logs",
      async ({ request, query, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await readRunner(env, "", query.after ?? 0);
        } catch {
          set.status = 502;
          return { error: "Runner unavailable" };
        }
      },
      {
        query: t.Object({
          after: t.Optional(t.Numeric({ minimum: 0, multipleOf: 1 })),
        }),
      },
    )
    .get(
      "/jobs/:id",
      async ({ request, params, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await readRunner(env, params.id);
        } catch {
          set.status = 502;
          return { error: "Runner unavailable" };
        }
      },
      { params: t.Object({ id: t.String({ format: "uuid" }) }) },
    )
    .get(
      "/jobs/:id/logs",
      async ({ request, params, query, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await readRunner(env, params.id, query.after ?? 0);
        } catch {
          set.status = 502;
          return { error: "Runner unavailable" };
        }
      },
      {
        params: t.Object({ id: t.String({ format: "uuid" }) }),
        query: t.Object({
          after: t.Optional(t.Numeric({ minimum: 0, multipleOf: 1 })),
        }),
      },
    )
    .post(
      "/files/index",
      async ({ request, body, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await filePathIndex(env, body.repository, body.ref);
        } catch {
          set.status = 400;
          return { error: "File index unavailable" };
        }
      },
      {
        body: t.Object({
          repository: t.String({
            pattern: "^[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}$",
          }),
          ref: t.String({ minLength: 1, maxLength: 256 }),
        }),
        detail: { tags: ["File Intelligence"] },
      },
    )
    .post(
      "/files/:operation",
      async ({ request, body, params, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const service = createFileIntelligence(env);
        const input = service.contextSchema.safeParse(body);
        if (!input.success) {
          set.status = 400;
          return { error: "Invalid file query" };
        }
        const result = await (params.operation === "history"
          ? service.history(input.data)
          : params.operation === "impact"
            ? service.impact(input.data)
            : params.operation === "context"
              ? service.context(input.data)
              : service.select(input.data, params.operation));
        if (result.isError) set.status = 400;
        return JSON.parse(result.content[0].text);
      },
      {
        params: t.Object({
          operation: t.Union([
            t.Literal("context"),
            t.Literal("history"),
            t.Literal("impact"),
            t.Literal("dependencies"),
            t.Literal("dependents"),
            t.Literal("tests"),
            t.Literal("related"),
          ]),
        }),
        body: t.Object({
          repository: t.String(),
          path: t.String(),
          ref: t.Optional(t.String()),
          page: t.Optional(t.Number()),
          limit: t.Optional(t.Number()),
          depth: t.Optional(t.Number()),
        }),
        detail: { tags: ["File Intelligence"] },
      },
    )
    .all("/runtime/*", ({ request }) => handleRuntime(request, env), {
      parse: "none",
    })
    .get("/session", async ({ request, set }) => {
      set.headers["cache-control"] = "no-store";
      if (!env.CF_ACCESS_TEAM_DOMAIN || !env.CF_ACCESS_AUD) {
        set.status = 503;
        return { authenticated: false, reason: "access_configuration_missing" };
      }
      if (!(await accessIdentity(request, env))) {
        set.status = 401;
        return { authenticated: false, reason: "access_identity_unverified" };
      }
      return { authenticated: true };
    })
    .post(
      "/github/workflows/dispatch",
      async ({ request, body, set }) => {
        set.headers["cache-control"] = "no-store";
        const secret = env.ORB_DISPATCH_TOKEN;
        const supplied = request.headers.get("authorization") ?? "";
        if (
          !secret ||
          secret.length < 32 ||
          !(await equalDispatchToken(supplied, "Bearer " + secret))
        ) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        if (githubAuthMode(env) !== "app") {
          set.status = 503;
          return { error: "GitHub App required for dispatch" };
        }
        const [owner, repo] = body.repository.split("/");
        const path = ".github/workflows/" + body.workflow;
        try {
          const source = await workflowSource(
            env,
            owner!,
            repo!,
            path,
            body.ref,
          );
          const outcome = await dispatchWorkflow(
            env,
            { owner: owner!, repo: repo! },
            {
              path,
              ref: body.ref,
              sha: source.sha,
              inputs: body.inputs ?? {},
            },
          );
          set.status = outcome.status;
          return outcome.result;
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error: "Dispatch not confirmed; check GitHub before retrying",
          };
        }
      },
      {
        body: t.Object({
          repository: t.String({
            pattern: "^[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}$",
          }),
          workflow: t.String({
            pattern: "^[A-Za-z0-9_.-]+\\.ya?ml$",
            maxLength: 230,
          }),
          ref: t.String({ minLength: 1, maxLength: 255 }),
          inputs: t.Optional(
            t.Record(
              t.String({ maxLength: 255 }),
              t.String({ maxLength: 65535 }),
            ),
          ),
        }),
        detail: {
          tags: ["GitHub"],
          summary: "Dispatch workflow using machine credentials",
        },
      },
    )
    .get(
      "/previews",
      async ({ request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        return { previews: await listPreviews(env.ORB_DB) };
      },
      {
        detail: {
          tags: ["Previews"],
          summary: "List registered preview deployments",
        },
      },
    )
    .put(
      "/previews/:project/:pr",
      async ({ request, params, body, set }) => {
        set.headers["cache-control"] = "no-store";
        const secret = env.ORB_PREVIEW_TOKEN;
        if (
          !secret ||
          secret.length < 32 ||
          !(await equalDispatchToken(
            request.headers.get("authorization") ?? "",
            "Bearer " + secret,
          ))
        ) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        if (params.project !== "sandbox") {
          set.status = 400;
          return { error: "Unsupported project" };
        }
        const accepted = await updatePreview(env.ORB_DB, {
          project: params.project,
          pr: params.pr,
          sha: body.sha,
          runId: body.runId,
          status: body.status,
        });
        if (!accepted) set.status = 409;
        return { accepted };
      },
      {
        params: t.Object({
          project: t.String(),
          pr: t.Numeric({ minimum: 1, maximum: 999999999, multipleOf: 1 }),
        }),
        body: t.Object({
          sha: t.String({ pattern: "^[a-f0-9]{40}$" }),
          runId: t.String({ pattern: "^[1-9][0-9]{0,17}$" }),
          status: t.Union([
            t.Literal("building"),
            t.Literal("ready"),
            t.Literal("failed"),
            t.Literal("removed"),
          ]),
        }),
        detail: {
          tags: ["Previews"],
          summary: "Register pilot preview lifecycle from CI",
        },
      },
    )
    .get("/github/gateway/metrics", async ({ request, set }) => {
      if (!(await accessIdentity(request, env))) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      set.headers["cache-control"] = "no-store";
      return { ...gatewayMetrics(), authMode: githubAuthMode(env) };
    })
    .get(
      "/github/repositories",
      async ({ request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        set.headers["cache-control"] = "no-store";
        if (githubAuthMode(env) === "unconfigured") {
          set.status = 503;
          return { error: "GitHub credentials unavailable" };
        }
        try {
          return await (
            await GitHubGateway.create(env.ORB_DB, env)
          ).repositories((env.ORB_CI_REPOSITORIES ?? "").split(","));
        } catch {
          set.status = 502;
          return { error: "Repository discovery failed" };
        }
      },
      {
        detail: {
          tags: ["System"],
          summary: "Discover accessible configured repositories",
        },
      },
    )
    .get(
      "/github/:owner/:repo/files",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "contents",
            query.page ?? 1,
            query.limit ?? 30,
            { path: query.path, ref: query.ref },
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: t.Object({
          page: t.Optional(t.Numeric({ minimum: 1, maximum: 1000 })),
          limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
          path: t.Optional(t.String({ maxLength: 1024 })),
          ref: t.Optional(t.String({ maxLength: 256 })),
        }),
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/environments",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "environments",
            query.page ?? 1,
            query.limit ?? 100,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return { error: "Repository environments unavailable" };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/tags",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "tags",
            query.page ?? 1,
            query.limit ?? 100,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return { error: "Repository tags unavailable" };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/branches",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "branches",
            query.page ?? 1,
            query.limit ?? 30,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/pulls",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "pulls",
            query.page ?? 1,
            query.limit ?? 30,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/commits",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "commits",
            query.page ?? 1,
            query.limit ?? 30,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/actions/workflows",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "actions/workflows",
            query.page ?? 1,
            query.limit ?? 30,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/actions/runs",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            "actions/runs",
            query.page ?? 1,
            query.limit ?? 30,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "GitHub request failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: paginationQuery,
        detail: { tags: ["GitHub"] },
      },
    )
    .get(
      "/github/:owner/:repo/workflow-source",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await workflowSource(
            env,
            params.owner,
            params.repo,
            query.path,
            query.ref,
          );
        } catch (error) {
          set.status = error instanceof GatewayError ? error.status : 502;
          return {
            error:
              error instanceof GatewayError
                ? error.message
                : "Workflow source lookup failed",
          };
        }
      },
      {
        params: repositoryParams,
        query: t.Object({
          path: t.String({
            pattern: "^\\.github/workflows/[A-Za-z0-9_.-]+\\.ya?ml$",
            maxLength: 255,
          }),
          ref: t.Optional(t.String({ minLength: 1, maxLength: 255 })),
        }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .get(
      "/github/:owner/:repo/actions/runs/:runId",
      async ({ params, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            `actions/runs/${params.runId}`,
            1,
            1,
          );
        } catch (e) {
          set.status = e instanceof GatewayError ? e.status : 502;
          return { error: "Run unavailable" };
        }
      },
      {
        params: t.Object({
          ...repositoryParams.properties,
          runId: t.Numeric({
            minimum: 1,
            maximum: Number.MAX_SAFE_INTEGER,
            multipleOf: 1,
          }),
        }),
      },
    )
    .get(
      "/github/:owner/:repo/actions/runs/:runId/jobs",
      async ({ params, query, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await repositoryRead(
            env,
            params.owner,
            params.repo,
            `actions/runs/${params.runId}/jobs`,
            query.page ?? 1,
            query.limit ?? 100,
          );
        } catch (e) {
          set.status = e instanceof GatewayError ? e.status : 502;
          return { error: "Jobs unavailable" };
        }
      },
      {
        params: t.Object({
          ...repositoryParams.properties,
          runId: t.Numeric({
            minimum: 1,
            maximum: Number.MAX_SAFE_INTEGER,
            multipleOf: 1,
          }),
        }),
        query: paginationQuery,
      },
    )
    .post(
      "/github/:owner/:repo/actions/dispatch",
      async ({ params, body, request, set }) => {
        set.headers["cache-control"] = "no-store";
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        if (request.headers.get("origin") !== "https://orb.migos.club") {
          set.status = 403;
          return { error: "Dispatch requires production Studio origin" };
        }
        const outcome = await dispatchWorkflow(env, params, body);
        set.status = outcome.status;
        return outcome.result;
      },
      {
        params: repositoryParams,
        body: t.Object({
          path: t.String({
            pattern: "^\\.github/workflows/[A-Za-z0-9_.-]+\\.ya?ml$",
            maxLength: 255,
          }),
          ref: t.String({ minLength: 1, maxLength: 255 }),
          sha: t.String({ pattern: "^[a-f0-9]{40}$" }),
          inputs: t.Record(
            t.String({ maxLength: 255 }),
            t.String({ maxLength: 65535 }),
          ),
        }),
        detail: {
          tags: ["Workflow Builder"],
          summary: "Dispatch a published workflow",
        },
      },
    )
    .post(
      "/workflows/validate",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        return validateWorkflow(body.yaml);
      },
      {
        body: t.Object({ yaml: t.String({ maxLength: 262144 }) }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .post(
      "/workflows/parse",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        return parseWorkflow(body.yaml);
      },
      {
        body: t.Object({ yaml: t.String({ maxLength: 262144 }) }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .post(
      "/workflows/transform",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return replaceScalar(body.yaml, body.path, body.value);
        } catch {
          set.status = 422;
          return { error: "Unsupported scalar transformation" };
        }
      },
      {
        body: t.Object({
          yaml: t.String({ maxLength: 262144 }),
          path: t.Array(
            t.Union([t.String({ maxLength: 255 }), t.Integer({ minimum: 0 })]),
            {
              minItems: 1,
              maxItems: 100,
            },
          ),
          value: t.String({ maxLength: 65536 }),
        }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .post(
      "/workflows/edit-needs",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return editJobNeeds(body.yaml, body.job, body.needs);
        } catch (error) {
          set.status = 422;
          return {
            error:
              error instanceof Error
                ? error.message
                : "Unsupported dependency edit",
          };
        }
      },
      {
        body: t.Object({
          yaml: t.String({ maxLength: 262144 }),
          job: t.String({ maxLength: 255 }),
          needs: t.Array(t.String({ maxLength: 255 }), { maxItems: 300 }),
        }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .post(
      "/workflows/edit",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return editWorkflow(body.yaml, body.edit);
        } catch (error) {
          set.status = 422;
          return {
            error: error instanceof Error ? error.message : "Unsupported edit",
          };
        }
      },
      {
        body: t.Object({
          yaml: t.String({ maxLength: 262144 }),
          edit: t.Object({
            kind: t.Union([
              t.Literal("add-job"),
              t.Literal("duplicate-job"),
              t.Literal("add-step"),
              t.Literal("remove-step"),
              t.Literal("move-step"),
              t.Literal("configure-step"),
              t.Literal("configure-job"),
              t.Literal("configure-workflow"),
            ]),
            job: t.String({ maxLength: 255 }),
            id: t.Optional(t.String({ maxLength: 255 })),
            name: t.Optional(t.String({ maxLength: 255 })),
            run: t.Optional(t.String({ maxLength: 65536 })),
            uses: t.Optional(t.String({ maxLength: 255 })),
            inputs: t.Optional(
              t.Record(
                t.String({ maxLength: 255 }),
                t.String({ maxLength: 65536 }),
              ),
            ),
            jobFields: t.Optional(
              t.Record(
                t.String({ maxLength: 64 }),
                t.String({ maxLength: 65536 }),
              ),
            ),
            index: t.Optional(t.Integer({ minimum: 0 })),
            direction: t.Optional(t.Union([t.Literal(-1), t.Literal(1)])),
            condition: t.Optional(t.String({ maxLength: 65536 })),
            timeout: t.Optional(t.Integer({ minimum: 1, maximum: 360 })),
            continueOnError: t.Optional(t.Boolean()),
            env: t.Optional(
              t.Record(
                t.String({ maxLength: 255 }),
                t.String({ maxLength: 65536 }),
              ),
            ),
          }),
        }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .post(
      "/workflows/inspect",
      async ({ body, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        return inspectWorkflow(body.yaml);
      },
      {
        body: t.Object({ yaml: t.String({ maxLength: 262144 }) }),
        detail: { tags: ["Workflow Builder"] },
      },
    )
    .get(
      "/actions/versions",
      async ({ query, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await (
            await GitHubGateway.create(env.ORB_DB, env)
          ).versions(query.owner, query.repo);
        } catch {
          set.status = 502;
          return { error: "Version lookup failed" };
        }
      },
      {
        query: t.Object({
          owner: t.String({ pattern: "^[A-Za-z0-9-]{1,39}$" }),
          repo: t.String({ pattern: "^[A-Za-z0-9_.-]{1,100}$" }),
        }),
      },
    )
    .get(
      "/actions/search",
      async ({ query, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await (
            await GitHubGateway.create(env.ORB_DB, env)
          ).search(query.q);
        } catch {
          set.status = 502;
          return { error: "GitHub search failed" };
        }
      },
      { query: t.Object({ q: t.String({ minLength: 2, maxLength: 100 }) }) },
    )
    .get(
      "/actions/resolve",
      async ({ query, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        try {
          return await (
            await GitHubGateway.create(env.ORB_DB, env)
          ).resolve(query.uses);
        } catch {
          set.status = 502;
          return { error: "Action resolution failed" };
        }
      },
      { query: t.Object({ uses: t.String({ minLength: 3, maxLength: 250 }) }) },
    )
    .get(
      "/health",
      ({ set }) => {
        set.headers["cache-control"] = "no-store";

        return {
          status: "ok" as const,
          service: "orb-api" as const,
          version: "0.2.0",
          ...releaseIdentity(
            (
              env as typeof env & {
                ORB_RELEASE_SHA?: string;
              }
            ).ORB_RELEASE_SHA,
          ),
        };
      },
      { detail: { tags: ["System"], summary: "Health check" } },
    )
    .get(
      "/meta",
      () => ({
        name: "orb",
        apiVersion: "v1",
        capabilities: ["events", "connectors", "automation"],
      }),
      { detail: { tags: ["System"], summary: "API capabilities" } },
    )
    .get(
      "/github/:owner/:repo/pulls/:number/ci",
      async ({ params, request, set }) => {
        const { owner, repo, number } = params;
        const url = new URL(request.url);
        const wantsPage = url.searchParams.get("view") === "page";
        const wantsLog = url.searchParams.get("log") === "1";
        const label = `${owner}/${repo} #${number}`;
        const respond = (body: Parameters<typeof ciPage>[1], status = 200) => {
          if (wantsPage) return ciPage(label, body, status);
          set.status = status;
          return body;
        };
        set.headers["cache-control"] = "no-store";
        set.headers.vary = "Origin";
        if (request.headers.get("origin") === "https://github.com") {
          set.headers["access-control-allow-origin"] = "https://github.com";
          set.headers["access-control-allow-credentials"] = "true";
        }
        if (!(await accessIdentity(request, env))) {
          return respond({ error: "Sessão do Orb necessária." }, 401);
        }
        const allowlist = env.ORB_CI_REPOSITORIES?.toLowerCase()
          .split(",")
          .map((value) => value.trim());
        if (!allowlist?.includes(`${owner}/${repo}`.toLowerCase())) {
          return respond(
            { error: "Repositório indisponível para este conector." },
            404,
          );
        }
        const token = await githubToken(env).catch(() => null);
        if (!token) {
          return respond(
            { error: "Conector de CI do GitHub ainda não configurado." },
            503,
          );
        }
        const cacheKey = url;
        cacheKey.search = "";
        try {
          if (wantsLog) {
            // Recheck the latest run before retrieving privileged log content.
            const status = await readPrFailure(owner, repo, number, token);
            const excerpt = status.failure
              ? await readStepLog(owner, repo, status.failure, token).catch(
                  () => null,
                )
              : null;
            return respond({ ...status, excerpt });
          }
          const edgeCache = await caches.open("orb-github-pr-ci-v2");
          const cached = await edgeCache.match(cacheKey.href);
          if (cached)
            return respond(
              await cached.json<Awaited<ReturnType<typeof readPrFailure>>>(),
            );
          const status = await readPrFailure(owner, repo, number, token);
          await edgeCache.put(
            cacheKey.href,
            Response.json(status, {
              headers: { "Cache-Control": "max-age=15" },
            }),
          );
          return respond(status);
        } catch {
          return respond(
            { error: "Não foi possível consultar o CI no GitHub." },
            502,
          );
        }
      },
      {
        params: t.Object({
          owner: t.String({ pattern: "^[A-Za-z0-9-]{1,39}$" }),
          repo: t.String({ pattern: "^[A-Za-z0-9_.-]{1,100}$" }),
          number: t.Numeric({ minimum: 1, maximum: 2147483647, multipleOf: 1 }),
        }),
        detail: {
          tags: ["System"],
          summary: "Inspect the latest workflow failure for a pull request",
        },
      },
    )
    .post(
      "/events/validate",
      ({ body }) => ({ valid: true as const, event: body }),
      {
        body: eventSchema,
        detail: {
          tags: ["Events"],
          summary: "Validate an event without persisting it",
        },
      },
    )
    .post(
      "/events",
      async ({ body, request, set }) => {
        if (
          !authorized(
            request.headers.get("authorization"),
            env.ORB_INGEST_TOKEN ?? "",
          )
        ) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const { record, created } = await persistEvent(env.ORB_DB, body);
        if (record.status === "pending") {
          try {
            await env.ORB_EVENTS.send({ eventId: record.id });
            await markQueued(env.ORB_DB, record.id);
          } catch {
            // Durable D1 record remains pending for a future recovery sweep.
            set.status = 503;
            return {
              error: "Queue unavailable; event retained for recovery",
              id: record.id,
            };
          }
        }
        set.status = created ? 202 : 200;
        return {
          id: record.id,
          created,
          status: record.status === "pending" ? "queued" : record.status,
        };
      },
      {
        body: eventSchema,
        detail: { tags: ["Events"], summary: "Ingest an event idempotently" },
      },
    )
    .get(
      "/events",
      async ({ query, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const clauses: string[] = [];
        const values: string[] = [];
        if (query.source) {
          clauses.push("source = ?");
          values.push(query.source);
        }
        if (query.status) {
          clauses.push("status = ?");
          values.push(query.status);
        }
        if (query.type) {
          clauses.push("type = ?");
          values.push(query.type);
        }
        const order = query.sort === "oldest" ? "ASC" : "DESC";
        const where = clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "";
        const limit = query.limit ?? 25;
        const offset = query.offset ?? 0;
        const records = await env.ORB_DB.prepare(
          `SELECT id, type, source, subject_id, occurred_at, observed_at, status, attempts
         FROM events${where} ORDER BY created_at ${order}, id ${order} LIMIT ? OFFSET ?`,
        )
          .bind(...values, limit, offset)
          .all();
        const total = await env.ORB_DB.prepare(
          `SELECT COUNT(*) AS total FROM events${where}`,
        )
          .bind(...values)
          .first<{ total: number }>();
        return {
          items: records.results,
          total: total?.total ?? 0,
          limit,
          offset,
        };
      },
      {
        query: t.Object({
          source: t.Optional(t.String({ minLength: 1 })),
          type: t.Optional(t.String({ minLength: 1 })),
          status: t.Optional(
            t.Union([
              t.Literal("pending"),
              t.Literal("queued"),
              t.Literal("processed"),
              t.Literal("failed"),
            ]),
          ),
          limit: t.Optional(
            t.Integer({ minimum: 1, maximum: 100, default: 25 }),
          ),
          offset: t.Optional(t.Integer({ minimum: 0, default: 0 })),
          sort: t.Optional(t.Union([t.Literal("newest"), t.Literal("oldest")])),
        }),
        detail: {
          tags: ["Events"],
          summary: "List events with typed filters and pagination",
        },
      },
    )
    .get("/connectors/jardim/deliveries", async ({ request, set }) => {
      if (!(await accessIdentity(request, env))) {
        set.status = 401;
        return { error: "Unauthorized" };
      }
      const rows = await env.ORB_DB.prepare(
        "SELECT event_id,state,attempts,last_error,next_attempt_at,updated_at FROM connector_deliveries ORDER BY updated_at DESC LIMIT 100",
      ).all();
      return {
        enabled: env.JARDIM_CAPTURE_ENABLED === "true",
        items: rows.results,
      };
    })
    .post(
      "/connectors/jardim/deliveries/:id/replay",
      async ({ request, params, set }) => {
        if (
          !(await accessIdentity(request, env)) ||
          request.headers.get("origin") !== new URL(request.url).origin
        ) {
          set.status = 403;
          return { error: "Forbidden" };
        }
        await replayDelivery(env.ORB_DB, params.id);
        return { accepted: true };
      },
    )
    .get(
      "/events/:id",
      async ({ params, request, set }) => {
        if (!(await accessIdentity(request, env))) {
          set.status = 401;
          return { error: "Unauthorized" };
        }
        const record = await env.ORB_DB.prepare(
          "SELECT id, type, source, subject_id, occurred_at, observed_at, status, attempts FROM events WHERE id = ?",
        )
          .bind(params.id)
          .first();
        if (!record) {
          set.status = 404;
          return { error: "Event not found" };
        }
        return record;
      },
      {
        params: t.Object({ id: t.String() }),
        detail: {
          tags: ["Events"],
          summary: "Inspect event processing status",
        },
      },
    );
}

export type OrbApi = ReturnType<typeof createApp>;

export default {
  async fetch(request: Request, env: Bindings) {
    try {
      const path = new URL(request.url).pathname;
      if (path.startsWith("/flow/commit/"))
        return handleFlowCommit(request, env);
      const toolRoute = /^\/mcp\/tools\/([a-zA-Z0-9_-]+)$/.exec(path);
      if (
        toolRoute ||
        ["/mcp", "/mcp/docs", "/mcp/openapi.json"].includes(path)
      ) {
        const secret = env.ORB_DISPATCH_TOKEN;
        const configured = !!secret && secret.length >= 32;
        const bearer =
          configured &&
          (await equalDispatchToken(
            request.headers.get("authorization") ?? "",
            "Bearer " + secret,
          ));
        // Only accept a signed Access assertion for the dedicated MCP audience.
        // Never accept a browser cookie or the Studio application's audience.
        const assertion = request.headers.get("cf-access-jwt-assertion");
        let authReason = "missing_mcp_audience_or_assertion";
        const identity =
          env.CF_ACCESS_MCP_AUD && assertion
            ? await accessIdentity(
                new Request(request.url, {
                  headers: { "cf-access-jwt-assertion": assertion },
                }),
                {
                  CF_ACCESS_TEAM_DOMAIN: env.CF_ACCESS_TEAM_DOMAIN,
                  CF_ACCESS_AUD: env.CF_ACCESS_MCP_AUD,
                },
                (reason) => {
                  authReason = reason;
                },
              )
            : null;
        if (!configured || (!bearer && !identity)) {
          console.warn(
            JSON.stringify({
              component: "orb.mcp.auth",
              reason: !configured
                ? "dispatch_token_not_configured"
                : authReason,
              assertionPresent: !!assertion,
              audienceConfigured: !!env.CF_ACCESS_MCP_AUD,
              teamConfigured: !!env.CF_ACCESS_TEAM_DOMAIN,
            }),
          );
          return Response.json(
            { error: "Unauthorized" },
            {
              status: 401,
              headers: {
                "cache-control": "no-store",
                "www-authenticate": "Bearer",
              },
            },
          );
        }
        if (toolRoute) {
          if (request.method !== "POST") {
            return new Response(null, {
              status: 405,
              headers: { allow: "POST" },
            });
          }
          const args: unknown = await request.json().catch(() => null);
          if (!args || typeof args !== "object" || Array.isArray(args)) {
            return Response.json(
              { error: "Expected a JSON object" },
              { status: 400 },
            );
          }
          const response = await serveDispatchMcp(
            new Request(new URL("/mcp", request.url), {
              method: "POST",
              headers: {
                "content-type": "application/json",
                accept: "application/json, text/event-stream",
              },
              body: JSON.stringify({
                jsonrpc: "2.0",
                id: 1,
                method: "tools/call",
                params: { name: toolRoute[1], arguments: args },
              }),
            }),
            async () => new Response(null, { status: 405 }),
            env,
          );
          return restToolResponse(response);
        }
        if (path !== "/mcp") {
          if (request.method !== "GET") {
            return new Response(null, {
              status: 405,
              headers: { allow: "GET" },
            });
          }
          if (path === "/mcp/docs") return mcpDocs();
          const tools: Parameters<typeof mcpOpenApi>[0] = [];
          let cursor: string | undefined;
          do {
            const response = await serveDispatchMcp(
              new Request(new URL("/mcp", request.url), {
                method: "POST",
                headers: {
                  "content-type": "application/json",
                  accept: "application/json, text/event-stream",
                },
                body: JSON.stringify({
                  jsonrpc: "2.0",
                  id: 1,
                  method: "tools/list",
                  params: cursor ? { cursor } : {},
                }),
              }),
              async () => new Response(null, { status: 405 }),
              env,
            );
            if (!response.ok) throw new Error("MCP catalog unavailable");
            const catalog = (await response.json()) as {
              result?: {
                tools: Parameters<typeof mcpOpenApi>[0];
                nextCursor?: string;
              };
            };
            if (!catalog.result) throw new Error("MCP catalog unavailable");
            tools.push(...catalog.result.tools);
            cursor = catalog.result.nextCursor;
          } while (cursor);
          return Response.json(mcpOpenApi(tools), {
            headers: { "cache-control": "no-store" },
          });
        }
        return await serveDispatchMcp(
          request,
          async (internal) => {
            // Internal capability stays server-side; REST authorization is unchanged.
            const headers = new Headers(internal.headers);
            headers.set("authorization", "Bearer " + secret);
            return createApp(env).fetch(new Request(internal, { headers }));
          },
          env,
        );
      }
      if (new URL(request.url).pathname === "/v1/webhooks/github") {
        return handleGitHubWebhook(request, env);
      }
      return await createApp(env).fetch(request);
    } catch (error) {
      console.error(
        "orb.fetch failed",
        error instanceof Error ? error.stack : "Unknown error",
      );
      return Response.json({ error: "Internal server error" }, { status: 500 });
    }
  },
  async scheduled(_controller: ScheduledController, env: Bindings) {
    await env.ORB_DB.prepare("DELETE FROM github_cache WHERE expires_at <= ?")
      .bind(Date.now())
      .run()
      .catch(() => null);
    const result = await recoverOutbox(env.ORB_DB, env.ORB_EVENTS);
    console.log(JSON.stringify({ component: "orb.outbox", ...result }));
  },
  async queue(batch: MessageBatch<{ eventId: string }>, env: Bindings) {
    for (const message of batch.messages) {
      try {
        // Processing handlers will be registered by connector modules.
        // For now only mark processed after successful durable receipt.
        const state = await env.ORB_DB.prepare(
          "SELECT status FROM events WHERE id=?",
        )
          .bind(message.body.eventId)
          .first<{ status: string }>();
        if (state?.status === "failed") {
          message.ack();
          continue;
        }
        const delivery = await env.ORB_DB.prepare(
          "SELECT state FROM connector_deliveries WHERE event_id=?",
        )
          .bind(message.body.eventId)
          .first<{ state: string }>();
        if (delivery?.state !== "delivered")
          await processDelivery(env.ORB_DB, message.body.eventId, env);
        await markReceived(env.ORB_DB, message.body.eventId);
        message.ack();
      } catch {
        message.retry({ delaySeconds: 60 });
      }
    }
  },
};
