import { githubFetch } from "./mcp/github-client";
import { inspectWorkflow } from "@orb/workflow-core";
import { workflowSource } from "./workflow-builder";
import {
  githubToken,
  githubAuthMode,
  githubAppDiagnostics,
} from "./github-auth";
import { GatewayError } from "./repository-read";

export type DispatchEnvironment = Parameters<typeof workflowSource>[0] &
  Parameters<typeof githubToken>[0];
export type DispatchBody = {
  path: string;
  ref: string;
  sha?: string;
  inputs: Record<string, string>;
};

type DispatchStage = "source" | "inspect" | "token" | "request" | "decode";

export function dispatchFailure(stage: DispatchStage, error: unknown) {
  const status =
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
      ? error.status
      : null;
  return {
    error:
      stage === "source" || stage === "inspect" || stage === "token"
        ? "Dispatch not sent; preflight failed"
        : "Dispatch not confirmed; check GitHub before retrying",
    stage,
    errorType: error instanceof Error ? error.name : "Unknown",
    status,
  };
}

// Only expose known diagnostic fields, never arbitrary upstream bodies.
export async function dispatchRejection(
  response: Response,
  sensitive: string[] = [],
) {
  const clean = (value: unknown) => {
    if (typeof value !== "string") return undefined;
    let result = value.slice(0, 2048);
    for (const secret of sensitive
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)) {
      result = result.split(secret).join("[redacted]");
    }
    return result
      .replace(/(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]+/gi, "[redacted]")
      .replace(/Bearer\s+\S+/gi, "[redacted]")
      .replace(/[\x00-\x1f\x7f]/g, " ")
      .slice(0, 512);
  };
  let body: Record<string, unknown> = {};
  const reader = response.body?.getReader();
  if (reader) {
    try {
      const decoder = new TextDecoder();
      let size = 0;
      let raw = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          const parsed: unknown = JSON.parse(raw + decoder.decode());
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
            body = parsed as Record<string, unknown>;
          break;
        }
        size += value.byteLength;
        if (size > 16384) break;
        raw += decoder.decode(value, { stream: true });
      }
    } catch {
      /* Malformed or unavailable upstream diagnostics. */
    } finally {
      void reader.cancel().catch(() => {});
    }
  }
  const doc = body.documentation_url;
  const requestId = response.headers.get("x-github-request-id");
  const permissions = response.headers.get("x-accepted-github-permissions");
  return {
    error: "GitHub rejected dispatch (" + response.status + ")",
    stage: "request",
    status: response.status,
    github: {
      message: clean(body.message),
      documentationUrl:
        typeof doc === "string" &&
        /^https:\/\/docs\.github\.com\/[a-zA-Z0-9_./#-]{1,400}$/.test(doc)
          ? clean(doc)
          : undefined,
      requestId:
        requestId && /^[A-Fa-f0-9:]{1,128}$/.test(requestId)
          ? requestId
          : undefined,
      acceptedPermissions:
        permissions && /^[a-zA-Z0-9_=;, -]{1,512}$/.test(permissions)
          ? clean(permissions)
          : undefined,
    },
  };
}

type DispatchSchema = Record<
  string,
  {
    type?: string;
    required?: boolean;
    default?: unknown;
    options?: string[];
  }
>;

// Schema metadata only: never return submitted values or literal defaults.
export function describeDispatchInputs(schema: DispatchSchema) {
  return Object.entries(schema).map(([name, field]) => ({
    name,
    type: field.type ?? "string",
    required: field.required === true,
    hasDefault: field.default !== undefined,
    options: field.type === "choice" ? field.options : undefined,
  }));
}

export function validateDispatchInputs(
  schema: DispatchSchema,
  inputs: Record<string, string>,
) {
  const unknownInputs = Object.keys(inputs).filter(
    (key) => !Object.hasOwn(schema, key),
  );
  const missingInputs: string[] = [];
  const invalidInputs: string[] = [];
  for (const [key, field] of Object.entries(schema)) {
    const value = Object.hasOwn(inputs, key) ? inputs[key] : undefined;
    if (value === undefined) {
      if (field.required && field.default === undefined)
        missingInputs.push(key);
      continue;
    }
    if (
      (field.required && !value.trim()) ||
      (field.type === "boolean" && !["true", "false"].includes(value)) ||
      (field.type === "number" &&
        (!value.trim() || !Number.isFinite(Number(value)))) ||
      (field.type === "choice" && !field.options?.includes(value))
    )
      invalidInputs.push(key);
  }
  const payloadTooLarge =
    Object.keys(inputs).length > 25 || JSON.stringify(inputs).length > 65535;
  if (
    !payloadTooLarge &&
    !unknownInputs.length &&
    !missingInputs.length &&
    !invalidInputs.length
  )
    return null;
  return {
    error: "Invalid workflow dispatch inputs",
    stage: "inspect",
    status: 422,
    availableInputs: describeDispatchInputs(schema),
    unknownInputs: unknownInputs.slice(0, 25).map((key) => key.slice(0, 128)),
    missingInputs,
    invalidInputs,
    payloadTooLarge,
  };
}

export async function dispatchWorkflow(
  env: DispatchEnvironment,
  params: { owner: string; repo: string },
  body: DispatchBody,
) {
  const set = { status: 202 };
  const result = await (async () => {
    if (githubAuthMode(env) !== "app") {
      set.status = 503;
      return { error: "GitHub App required for dispatch" };
    }
    let stage: DispatchStage = "source";
    let availableInputs: ReturnType<typeof describeDispatchInputs> | undefined;
    try {
      const source = await workflowSource(
        env,
        params.owner,
        params.repo,
        body.path,
        body.ref,
      );
      if (body.sha && source.sha !== body.sha) {
        set.status = 409;
        return { error: "Published workflow changed; reload the form" };
      }
      stage = "inspect";
      const model = inspectWorkflow(source.yaml);
      if (!model.valid || !model.triggerNames.includes("workflow_dispatch")) {
        set.status = 422;
        return { error: "Workflow has no valid manual trigger" };
      }
      const schema = model.dispatchSchema as DispatchSchema;
      availableInputs = describeDispatchInputs(schema);
      const inputs = body.inputs;
      const validation = validateDispatchInputs(schema, inputs);
      if (validation) {
        set.status = 422;
        return validation;
      }
      stage = "token";
      const token = await githubToken(env);
      const repoUrl =
        "https://api.github.com/repos/" +
        encodeURIComponent(params.owner) +
        "/" +
        encodeURIComponent(params.repo);
      stage = "request";
      const response = await githubFetch(
        repoUrl +
          "/actions/workflows/" +
          encodeURIComponent(body.path.split("/").pop()!) +
          "/dispatches",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
            "User-Agent": "orb-api",
            "X-GitHub-Api-Version": "2026-03-10",
          },
          body: JSON.stringify({ ref: body.ref, inputs }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (!response.ok) {
        set.status =
          response.status === 403 ? 403 : response.status === 422 ? 422 : 502;
        return {
          ...(await dispatchRejection(response, [
            token,
            ...Object.values(inputs),
          ])),
          availableInputs,
          installation:
            response.status === 403
              ? await githubAppDiagnostics(env)
                  .then((diagnostics) => {
                    const configured = diagnostics.installations?.find(
                      (item) =>
                        item.id === diagnostics.configuredInstallationId,
                    );
                    return {
                      lookupStatus: diagnostics.installationsLookupStatus,
                      configuredInstallationMatches:
                        diagnostics.configuredInstallationMatches,
                      accountMatchesRepositoryOwner: configured
                        ? configured.account.toLowerCase() ===
                          params.owner.toLowerCase()
                        : undefined,
                      actionsPermission: configured?.actionsPermission,
                      suspended: configured?.suspended,
                    };
                  })
                  .catch(() => ({ unavailable: true }))
              : undefined,
        };
      }
      stage = "decode";
      const details = await response
        .json<{ workflow_run_id?: number }>()
        .catch(() => null);
      const runId = details?.workflow_run_id;
      set.status = 202;
      return {
        accepted: true,
        runId: Number.isSafeInteger(runId) && runId! > 0 ? runId : undefined,
        runUrl:
          Number.isSafeInteger(runId) && runId! > 0
            ? "https://github.com/" +
              params.owner +
              "/" +
              params.repo +
              "/actions/runs/" +
              runId
            : undefined,
        runsUrl:
          "https://github.com/" +
          params.owner +
          "/" +
          params.repo +
          "/actions/workflows/" +
          encodeURIComponent(body.path.split("/").pop()!),
      };
    } catch (error) {
      set.status = error instanceof GatewayError ? error.status : 502;
      return { ...dispatchFailure(stage, error), availableInputs };
    }
  })();
  return { status: set.status, result };
}
