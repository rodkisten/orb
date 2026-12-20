import { gcPolicyFromEnv } from "./worktrees/gc-policy.mjs";
import { createWorktreeHandler } from "./worktrees/http.mjs";
import { createHash, timingSafeEqual } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "node:http";
import { handlePrismaRequest } from "./prisma-http.mjs";
import { assertJobInput } from "./config.mjs";
import { validateHostExecArgv } from "./exec-policy.mjs";
import { handleRodlogRequest } from "./rodlog-http.mjs";

const digest = (value) => createHash("sha256").update(value).digest();

export function createHostServer({
  worktrees,
  inspectWorktreeExternal,
  normalizeDiagnostics,
  store,
  worker,
  projects,
  token,
  execToken,
  info,
  readUpdateStatus = async () => null,
  provisionInfisical = null,
  provisionExecToken = null,
}) {
  if (typeof token !== "string" || token.length < 32)
    throw new Error("Host agent token must contain at least 32 characters");
  const expected = digest("Bearer " + token);
  let execExpected =
    typeof execToken === "string" &&
    execToken.length >= 32 &&
    execToken !== token
      ? digest("Bearer " + execToken)
      : null;

  const handleWorktree = worktrees
    ? createWorktreeHandler({
        engine: worktrees,
        inspectExternal: inspectWorktreeExternal,
        projects,
        gcPolicy: gcPolicyFromEnv(process.env),
      })
    : null;

  return createServer(
    { requestTimeout: 10000, headersTimeout: 5000 },
    async (req, res) => {
      const reply = (status, value) => {
        res.writeHead(status, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(JSON.stringify(value));
      };
      const execRoute = (req.url ?? "").startsWith("/v1/");
      const auth = execRoute ? execExpected : expected;
      if (
        !auth ||
        !timingSafeEqual(digest(req.headers.authorization ?? ""), auth)
      ) {
        req.resume();
        return reply(401, { error: "Unauthorized" });
      }
      try {
        const url = new URL(req.url, "http://localhost");
        if (execRoute) {
          if (req.method === "GET" && url.pathname === "/v1/health")
            return reply(200, { enabled: true, runtime: "host" });
          if (req.method === "GET" && url.pathname === "/v1/jobs")
            return reply(200, { jobs: store.listExec() });
          if (req.method === "POST" && url.pathname === "/v1/exec") {
            const chunks = [];
            let size = 0;
            for await (const chunk of req) {
              size += chunk.length;
              if (size > 8192)
                return reply(413, { error: "Payload too large" });
              chunks.push(chunk);
            }
            const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const { project, argv, runtime, timeoutMs = 60000 } = input;
            if (
              !projects.has(project) ||
              runtime !== "host" ||
              !validateHostExecArgv(argv) ||
              !Number.isInteger(timeoutMs) ||
              timeoutMs < 100 ||
              timeoutMs > 600000
            )
              return reply(400, { error: "Invalid execution request" });
            return reply(202, {
              id: store.enqueue({
                project,
                recipe: "exec",
                mode: "local",
                exec: { argv, timeoutMs },
              }),
            });
          }
          const match =
            /^\/v1\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel|stream))?$/.exec(
              url.pathname,
            );
          if (!match || store.get(match[1])?.recipe !== "exec")
            return reply(404, { error: "Not found" });
          const [, id, action] = match;
          if (req.method === "GET" && action === "stream") {
            let cursor = 0;
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-store",
            });
            while (!res.destroyed) {
              const page = store.readLogs(id, cursor, 64);
              for (const event of page.events)
                res.write("data: " + JSON.stringify(event) + "\n\n");
              cursor = page.nextCursor;
              const job = store.get(id);
              if (
                !page.hasMore &&
                ["succeeded", "failed", "canceled"].includes(job.state)
              ) {
                res.end(
                  "event: done\ndata: " +
                    JSON.stringify({ state: job.state }) +
                    "\n\n",
                );
                return;
              }
              await delay(250);
            }
            return;
          }

          if (req.method === "GET" && action === "logs")
            return reply(
              200,
              store.readLogs(
                id,
                Number(url.searchParams.get("after") ?? 0),
                64,
              ),
            );
          if (req.method === "POST" && action === "cancel") {
            const accepted = worker.cancel(id);
            return reply(accepted ? 202 : 409, { accepted });
          }
          if (req.method === "GET" && !action) {
            const { result, exec_payload, ...job } = store.get(id);
            return reply(200, {
              ...job,
              result: result ? JSON.parse(result) : null,
            });
          }
          return reply(405, { error: "Method not allowed" });
        }
        if (url.pathname.startsWith("/prisma/")) {
          return await handlePrismaRequest(req, reply, url, {
            store,
            worker,
            projects,
          });
        }
        if (url.pathname.startsWith("/worktrees/")) {
          if (!handleWorktree) {
            req.resume();

            return reply(503, {
              error: "WORKTREES_UNAVAILABLE",
            });
          }

          return await handleWorktree(req, reply, url);
        }

        if (
          req.method === "POST" &&
          url.pathname === "/diagnostics/normalize"
        ) {
          return await handleRodlogRequest(req, reply, normalizeDiagnostics);
        }
        if (req.method === "GET" && url.pathname === "/info") {
          req.resume();

          return reply(200, info);
        }
        if (req.method === "GET" && url.pathname === "/self-update/status") {
          req.resume();
          return reply(200, {
            runtimeSha: info.runtimeSha ?? null,
            selfUpdate: await readUpdateStatus(),
          });
        }
        if (req.method === "POST" && url.pathname === "/admin/exec-token") {
          if (typeof provisionExecToken !== "function")
            return reply(503, { error: "Provisioning unavailable" });

          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 1024) return reply(413, { error: "Payload too large" });
            chunks.push(chunk);
          }

          const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const tokenValue = input?.token;

          if (
            typeof tokenValue !== "string" ||
            !/^[a-f0-9]{64}$/.test(tokenValue) ||
            tokenValue === token
          )
            return reply(400, { error: "Invalid exec token" });

          const result = await provisionExecToken(tokenValue);
          execExpected = digest("Bearer " + tokenValue);
          return reply(200, result);
        }

        if (
          req.method === "POST" &&
          [
            "/admin/infisical-credentials",
            "/admin/infisical-machine-identity",
          ].includes(url.pathname)
        ) {
          if (typeof provisionInfisical !== "function")
            return reply(503, { error: "Provisioning unavailable" });
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 8192) return reply(413, { error: "Payload too large" });
            chunks.push(chunk);
          }
          const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const result = await provisionInfisical({
            clientId: input?.clientId,
            clientSecret: input?.clientSecret,
            token: input?.token,
          });
          return reply(200, result);
        }
        if (req.method === "POST" && url.pathname === "/jobs") {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 8192) return reply(413, { error: "Payload too large" });
            chunks.push(chunk);
          }
          const input = assertJobInput(
            JSON.parse(Buffer.concat(chunks).toString("utf8")),
            projects,
          );
          return reply(202, { id: store.enqueue(input) });
        }
        const match = /^\/jobs\/([a-f0-9-]{36})(?:\/(logs|cancel))?$/.exec(
          url.pathname,
        );
        if (!match) return reply(404, { error: "Not found" });
        const [, id, action] = match;
        const job = store.get(id);
        if (!job || ["exec", "prisma-batch"].includes(job.recipe))
          return reply(404, { error: "Not found" });
        if (req.method === "GET" && !action) {
          const { result, exec_payload, ...metadata } = job;
          return reply(200, {
            ...metadata,
            result: result ? JSON.parse(result) : null,
          });
        }
        if (req.method === "GET" && action === "logs") {
          return reply(
            200,
            store.readLogs(
              id,
              Number(url.searchParams.get("after") ?? 0),
              Number(url.searchParams.get("limit") ?? 64),
            ),
          );
        }
        if (req.method === "POST" && action === "cancel") {
          req.resume();
          const accepted = worker.cancel(id);
          return reply(accepted ? 202 : 409, { accepted });
        }
        return reply(405, { error: "Method not allowed" });
      } catch (error) {
        if (res.headersSent) {
          res.end();
          return;
        }
        return reply(400, {
          error: "Invalid or unavailable operation",
          message:
            error?.message === "Infisical credential validation failed"
              ? "Infisical credential validation failed"
              : "Host operation failed",
        });
      }
    },
  );
}
