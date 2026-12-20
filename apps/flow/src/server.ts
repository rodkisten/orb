import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import type { V1TaskStatus } from "@hatchet-dev/typescript-sdk/core";
import { commitJournalInputSchema } from "./contracts.ts";
import { resolveCommitJournalInput } from "./commit-journal-workflow.ts";

// Bounded control plane for Orb Flow. The Cloudflare API proxies these routes
// behind Access. Submitting never blocks on the workflow: it returns the run
// id immediately and the engine owns continuation.

const digest = (value: string) => createHash("sha256").update(value).digest();

export interface FlowRuns {
  getStatus(runId: string): Promise<V1TaskStatus>;
  cancel(runId: string): Promise<void>;
  list(limit: number): Promise<unknown>;
}

export interface FlowCommitWorkflow {
  runNoWait(
    input: unknown,
  ): Promise<{ workflowRunId: string | Promise<string> }>;
}

export interface FlowServerOptions {
  runs: FlowRuns;
  workflows: { commit: FlowCommitWorkflow };
  token: string;
  log?: (event: {
    component: "orb.flow.http";
    route: string;
    status: number;
    durationMs: number;
  }) => void;
}

const MAX_BODY = 65536;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    let failed = false;

    const chunks: Buffer[] = [];

    req.on("data", (chunk: Buffer) => {
      if (failed) return;

      bytes += chunk.length;

      if (bytes > MAX_BODY) {
        failed = true;
        // Drain the remainder so the client can still read a clean 413.
        reject(
          Object.assign(new Error("body too large"), {
            code: "PAYLOAD_TOO_LARGE",
          }),
        );

        return;
      }

      chunks.push(chunk);
    });
    req.on("end", () => {
      if (failed) return;

      if (!chunks.length) return resolve(undefined);

      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(
          Object.assign(new Error("invalid json"), { code: "INVALID_JSON" }),
        );
      }
    });
    req.on("error", (error) => {
      if (!failed) reject(error);
    });
  });
}

export function createFlowServer(options: FlowServerOptions): Server {
  if (options.token.length < 32)
    throw new Error("Flow token must be >= 32 chars");

  const expected = digest("Bearer " + options.token);

  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const started = Date.now();

    let route = "unauthorized";

    const reply = (status: number, value: unknown) => {
      const body = JSON.stringify(value);

      res.writeHead(status, {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
      });
      res.end(body);

      try {
        options.log?.({
          component: "orb.flow.http",
          route,
          status,
          durationMs: Date.now() - started,
        });
      } catch {
        /* telemetry cannot affect requests */
      }
    };

    if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
      req.resume();

      return reply(401, { error: "Unauthorized" });
    }

    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");

      route = url.pathname.startsWith("/flow/status/")
        ? "status"
        : ((
            {
              "/health": "health",
              "/flow/submit": "submit",
              "/flow/list": "list",
              "/flow/cancel": "cancel",
            } as Record<string, string>
          )[url.pathname] ?? "unknown");

      if (req.method === "GET" && url.pathname === "/health") {
        req.resume();

        return reply(200, { ok: true });
      }

      if (req.method === "POST" && url.pathname === "/flow/submit") {
        const body = await readBody(req);
        const parsed = commitJournalInputSchema.safeParse(body);

        if (!parsed.success)
          return reply(400, {
            error: "invalid_input",
            issues: parsed.error.issues.length,
          });

        const input = resolveCommitJournalInput(parsed.data);
        const ref = await options.workflows.commit.runNoWait(input);
        const workflowRunId = await ref.workflowRunId;

        if (!uuid.test(workflowRunId)) throw new Error("invalid run id");

        return reply(202, {
          workflowRunId,
          operationId: input.operationId,
          accepted: true,
        });
      }

      if (req.method === "GET" && url.pathname.startsWith("/flow/status/")) {
        const runId = url.pathname.slice("/flow/status/".length);

        if (!uuid.test(runId)) return reply(400, { error: "invalid_run_id" });

        const status = await options.runs.getStatus(runId);

        return reply(200, {
          workflowRunId: runId,
          status,
          terminal: isTerminal(status),
        });
      }

      if (req.method === "GET" && url.pathname === "/flow/list") {
        const requested = Number(url.searchParams.get("limit") ?? 20);
        const limit = Number.isFinite(requested)
          ? Math.min(50, Math.max(1, Math.trunc(requested)))
          : 20;

        return reply(200, await options.runs.list(limit));
      }

      if (req.method === "POST" && url.pathname === "/flow/cancel") {
        const body = (await readBody(req)) as
          | { workflowRunId?: unknown }
          | undefined;
        const runId = String(body?.workflowRunId ?? "");

        if (!uuid.test(runId)) return reply(400, { error: "invalid_run_id" });

        await options.runs.cancel(runId);

        return reply(200, { workflowRunId: runId, canceled: true });
      }

      req.resume();

      return reply(404, { error: "not_found" });
    } catch (error) {
      const code = (error as { code?: string }).code;

      if (code === "INVALID_JSON" || code === "PAYLOAD_TOO_LARGE")
        return reply(code === "INVALID_JSON" ? 400 : 413, {
          error: code.toLowerCase(),
        });
      // Never echo internal messages; they may contain infrastructure detail.
      return reply(500, { error: "flow_error" });
    }
  });
}

function isTerminal(status: V1TaskStatus): boolean {
  return (
    status === "COMPLETED" || status === "FAILED" || status === "CANCELLED"
  );
}
