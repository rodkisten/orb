import { z } from "zod";
import { accessIdentity } from "./access-auth";
import { flowDeliveryPolicy, verifyFlowDelivery } from "./flow-delivery";
import { commitBatchSchema } from "./mcp/commit-batch-schema";
import { createCommitBatchHandler } from "./mcp/git";
import type { McpEnv } from "./mcp/shared";

type FlowBindings = McpEnv & {
  ORB_FLOW_API_TOKEN?: string;
  ORB_FLOW_DELIVERY_POLICY?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_FLOW_AUD?: string;
};

const inputSchema = commitBatchSchema
  .omit({
    allowDefaultBranch: true,
    resumePrepared: true,
    recoverCommitSha: true,
  })
  .extend({
    operationId: commitBatchSchema.shape.operationId.unwrap(),
    files: commitBatchSchema.shape.files.element
      .strict()
      .array()
      .min(1)
      .max(50),
    deploy: z.boolean().default(false),
    deadlineSeconds: z.number().int().min(30).max(3600).default(1800),
    correlationId: z.string().min(1).max(200).optional(),
    dryRun: z.boolean().default(false),
  })
  .strict();
const shaSchema = z.string().regex(/^[a-f0-9]{40}$/);
const gateSchema = z
  .object({
    commitSha: shaSchema,
    passed: z.boolean(),
    effectiveHeadSha: shaSchema,
    rebased: z.boolean().default(false),
    formatSkipped: z.boolean().default(false),
    failureCode: z.string().max(100).optional(),
  })
  .strict();
const publishSchema = z
  .object({ input: inputSchema, gate: gateSchema })
  .strict();
const deploySchema = z
  .object({
    input: inputSchema,
    published: z
      .object({
        sha: shaSchema,
        reachable: z.literal(true),
        url: z.string().url().optional(),
      })
      .strict(),
  })
  .strict();
const MAX_BODY = 131072;

function failure(code: string, status: number): Response {
  return Response.json(
    { code },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

async function matchesToken(
  supplied: string,
  secret: string,
): Promise<boolean> {
  const encoder = new TextEncoder();
  const [left, right] = await Promise.all(
    [supplied, "Bearer " + secret].map((value) =>
      crypto.subtle.digest("SHA-256", encoder.encode(value)),
    ),
  );
  const a = new Uint8Array(left);
  const b = new Uint8Array(right);

  let diff = 0;

  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;

  return diff === 0;
}

async function readBoundedJson(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > MAX_BODY)
    throw new Error("FLOW_PAYLOAD_TOO_LARGE");

  if (!request.body) throw new Error("FLOW_INVALID_BODY");

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });

  let bytes = 0;
  let body = "";

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > MAX_BODY) {
        await reader.cancel();

        throw new Error("FLOW_PAYLOAD_TOO_LARGE");
      }

      body += decoder.decode(value, { stream: true });
    }

    return JSON.parse(body + decoder.decode());
  } finally {
    reader.releaseLock();
  }
}

const pendingCodes = new Set([
  "FLOW_PREPARATION_PENDING",
  "ORB_QUALITY_GATE_FORMAT_PENDING",
  "ORB_QUALITY_GATE_FORMAT_APPLIED",
  "ORB_QUALITY_GATE_PENDING",
  "FLOW_PUBLICATION_UNCONFIRMED",
]);

type Dependencies = {
  identity: typeof accessIdentity;
  createHandler: typeof createCommitBatchHandler;
  verifyDelivery?: typeof verifyFlowDelivery;
};

export async function handleFlowCommit(
  request: Request,
  env: FlowBindings,
  dependencies: Dependencies = {
    identity: accessIdentity,
    createHandler: createCommitBatchHandler,
  },
): Promise<Response> {
  const path = new URL(request.url).pathname;

  if (
    ![
      "/flow/commit/gate",
      "/flow/commit/publish",
      "/flow/commit/deploy",
    ].includes(path)
  )
    return failure("FLOW_NOT_FOUND", 404);

  if (request.method !== "POST") return failure("FLOW_METHOD_NOT_ALLOWED", 405);

  const token = env.ORB_FLOW_API_TOKEN;
  const assertion = request.headers.get("cf-access-jwt-assertion");

  if (
    !token ||
    token.length < 32 ||
    !env.CF_ACCESS_FLOW_AUD ||
    !env.CF_ACCESS_TEAM_DOMAIN
  )
    return failure("FLOW_BRIDGE_UNCONFIGURED", 503);

  if (
    !assertion ||
    !(await matchesToken(request.headers.get("authorization") ?? "", token))
  )
    return failure("FLOW_UNAUTHORIZED", 401);

  const user = await dependencies.identity(
    new Request(request.url, {
      headers: { "cf-access-jwt-assertion": assertion },
    }),
    {
      CF_ACCESS_TEAM_DOMAIN: env.CF_ACCESS_TEAM_DOMAIN,
      CF_ACCESS_AUD: env.CF_ACCESS_FLOW_AUD,
    },
  );

  if (!user) return failure("FLOW_UNAUTHORIZED", 401);

  const deploying = path.endsWith("/deploy");

  if (deploying && !env.ORB_FLOW_DELIVERY_POLICY)
    return failure("FLOW_DEPLOY_POLICY_REQUIRED", 409);

  if (
    request.headers.get("content-type")?.split(";")[0]?.trim() !==
    "application/json"
  )
    return failure("FLOW_JSON_REQUIRED", 415);

  let raw: unknown;

  try {
    raw = await readBoundedJson(request);
  } catch (error) {
    return error instanceof Error && error.message === "FLOW_PAYLOAD_TOO_LARGE"
      ? failure("FLOW_PAYLOAD_TOO_LARGE", 413)
      : failure("FLOW_INVALID_BODY", 400);
  }

  const publishing = path.endsWith("/publish");
  const parsed = deploying
    ? deploySchema.safeParse(raw)
    : publishing
      ? publishSchema.safeParse(raw)
      : inputSchema.safeParse(raw);

  if (!parsed.success) return failure("FLOW_INVALID_INPUT", 400);

  const input = "input" in parsed.data ? parsed.data.input : parsed.data;
  const gate = "gate" in parsed.data ? parsed.data.gate : undefined;
  const published =
    "published" in parsed.data ? parsed.data.published : undefined;
  const delivery =
    input.deploy && !input.dryRun
      ? await flowDeliveryPolicy(
          env.ORB_FLOW_DELIVERY_POLICY,
          input.repository,
          input.branch,
        )
      : null;

  if (
    (input.deploy && !input.dryRun && !delivery) ||
    (deploying && (!delivery || !published))
  )
    return failure("FLOW_DEPLOY_POLICY_REQUIRED", 409);

  if (publishing && (input.dryRun || !gate?.passed))
    return failure("FLOW_PUBLISH_NOT_AUTHORIZED", 409);

  const {
    repository,
    branch,
    expectedHeadSha,
    message,
    files,
    operationId,
    allowSafeRebase,
  } = input;
  const phase = {
    ...(published
      ? { kind: "verify" as const, candidateSha: published.sha }
      : gate
        ? { kind: "publish" as const, candidateSha: gate.commitSha }
        : { kind: "gate" as const, dryRun: input.dryRun }),
    ...(delivery ? { deliveryPolicy: delivery.digest } : {}),
  };

  try {
    const result = await dependencies.createHandler(
      env,
      undefined,
      phase,
    )({
      repository,
      branch,
      expectedHeadSha,
      message,
      files,
      operationId,
      allowSafeRebase,
      allowDefaultBranch: false,
      dryRun: false,
    });
    const value = JSON.parse(result.content[0]?.text ?? "{}") as Record<
      string,
      unknown
    >;
    const code =
      typeof value.code === "string" && /^[A-Z0-9_]{1,100}$/.test(value.code)
        ? value.code
        : "FLOW_COMMIT_REJECTED";

    if (pendingCodes.has(code)) return failure(code, 503);

    if (result.isError) {
      if (
        value.error === "Resume publication unconfirmed" ||
        value.error ===
          "Commit publication not confirmed; inspect branch before retrying"
      )
        return failure("FLOW_PUBLICATION_UNCONFIRMED", 503);

      return failure(code, 409);
    }

    if (deploying && published && delivery) {
      if (value.sha !== published.sha)
        return failure("FLOW_PUBLICATION_UNCONFIRMED", 503);

      const evidence = await (
        dependencies.verifyDelivery ?? verifyFlowDelivery
      )(env, delivery.policy, published.sha);

      if (evidence.state === "failed")
        return failure("FLOW_DEPLOY_FAILED", 409);

      if (evidence.state !== "confirmed" || evidence.sha !== published.sha)
        return failure("FLOW_DEPLOY_PENDING", 503);

      return Response.json(
        { confirmed: true, deployedSha: evidence.sha, rollback: false },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    if (publishing) {
      if (!gate || value.sha !== gate.commitSha)
        return failure("FLOW_PUBLICATION_UNCONFIRMED", 503);

      return Response.json(
        { sha: gate.commitSha, reachable: true },
        {
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    const output = gateSchema.safeParse(value);

    if (!output.success || !output.data.passed)
      return failure("FLOW_GATE_PROOF_REQUIRED", 409);

    return Response.json(output.data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return failure("FLOW_BRIDGE_UNAVAILABLE", 503);
  }
}
