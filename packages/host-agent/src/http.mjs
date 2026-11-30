import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { assertJobInput, supportedRecipes } from "./config.mjs";

const digest = (value) => createHash("sha256").update(value).digest();

export function createHostServer({
  store,
  worker,
  projects,
  token,
  info,
  readUpdateStatus = async () => null,
}) {
  if (typeof token !== "string" || token.length < 32)
    throw new Error("Host agent token must contain at least 32 characters");
  const expected = digest("Bearer " + token);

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
      if (!timingSafeEqual(digest(req.headers.authorization ?? ""), expected)) {
        req.resume();
        return reply(401, { error: "Unauthorized" });
      }
      try {
        const url = new URL(req.url, "http://localhost");
        if (req.method === "GET" && url.pathname === "/info") {
          req.resume();
          return reply(200, {
            ...info,
            projects: [...projects.keys()],
            recipes: supportedRecipes,
            activeId: worker.activeId,
            selfUpdate: await readUpdateStatus(),
          });
        }
        if (req.method === "GET" && url.pathname === "/self-update/status") {
          req.resume();
          return reply(200, {
            runtimeSha: info.runtimeSha ?? null,
            selfUpdate: await readUpdateStatus(),
          });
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
        if (!job) return reply(404, { error: "Not found" });
        if (req.method === "GET" && !action) {
          const { result, ...metadata } = job;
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
        return reply(400, {
          error: "Invalid or unavailable operation",
          message: String(error?.message ?? error).slice(0, 200),
        });
      }
    },
  );
}
