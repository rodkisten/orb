import { createConnection, createServer } from "node:net";
import { chmod, lstat, mkdir, unlink } from "node:fs/promises";
import { runX3Live } from "./x3-live.mjs";
import { attachPrisma } from "./attach-prisma.mjs";
import { createAsyncRegistry } from "./async-registry.mjs";

if (process.env.ORB_PRISMA !== "1")
  throw new Error("Dedicated Prisma instance required");
const dir = "/tmp/orbrowser/prisma";
const socket = dir + "/capture.sock";
await mkdir(dir, { recursive: true, mode: 0o700 });
// Recover a socket left behind by an abrupt host shutdown.
async function recoverSocket() {
  const previous = await lstat(socket).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!previous) return;
  if (!previous.isSocket())
    throw new Error("Capture socket path is not a socket");
  await new Promise((resolve, reject) => {
    const probe = createConnection(socket);
    probe.setTimeout(2000, () =>
      probe.destroy(new Error("Capture socket probe timed out")),
    );
    probe.once("connect", () => {
      probe.destroy();
      reject(new Error("Capture socket already has an active listener"));
    });
    probe.once("error", (error) => {
      if (error.code === "ECONNREFUSED") resolve();
      else reject(error);
    });
  });
  const current = await lstat(socket);
  if (current.dev !== previous.dev || current.ino !== previous.ino)
    throw new Error("Capture socket changed during recovery");
  await unlink(socket);
  console.info("Recovered stale Prisma capture socket");
}
await recoverSocket();
const registry = createAsyncRegistry("/data/artifacts/prisma/contracts.sqlite");
let capture;
let busy = false;
let survey = null;
let surveyTask = null;
let liveResult = null;
let liveTask = null;
async function dispatch(operation) {
  if (operation === "dom-history") return registry.domSummary();
  if (operation === "dom-diff") return registry.domDiff();
  if (/^dom-history:[0-9]{1,4}$/.test(operation)) {
    return registry.domPage(Number(operation.split(":")[1]));
  }
  if (operation === "contracts") return registry.summary();
  if (/^contracts:[0-9]{1,4}$/.test(operation)) {
    return registry.page(Number(operation.split(":")[1]));
  }
  if (busy) throw new Error("Capture busy");
  busy = true;
  try {
    if (operation === "start") {
      if (!capture) {
        capture = await attachPrisma({
          onContract: registry.observe,
        });
      }
      if (!liveTask && !liveResult) {
        liveTask = runX3Live()
          .then((result) => {
            liveResult = result;
          })
          .catch(() => {
            liveResult = { status: "failed", reason: "runner unavailable" };
          })
          .finally(() => {
            liveTask = null;
          });
      }
      if (!surveyTask && !survey) {
        // Inspect the native home tab before the existing survey navigates away.
        surveyTask = Promise.resolve(liveTask)
          .then(() => capture.survey())
          .then((result) => {
            survey = result;
          })
          .catch(() => {
            survey = [];
          })
          .finally(() => {
            surveyTask = null;
          });
      }
      return {
        active: true,
        surveying: Boolean(surveyTask),
        testing: Boolean(liveTask),
      };
    }
    if (operation === "status") {
      // A fresh, read-only status does not start capture, navigate, or inject code.
      const nativeInspection =
        surveyTask || liveTask ? null : await runX3Live();

      // Persist only normalized structural metadata.
      if (nativeInspection?.semantic?.contract) {
        registry.observeDom(nativeInspection.semantic.contract);
      }
      return {
        active: Boolean(capture),
        registry: registry.health(),
        liveTest: liveResult,
        nativeInspection,
        testing: Boolean(liveTask),
        surveying: Boolean(surveyTask),
      };
    }
    if (operation === "network")
      return capture
        ? {
            liveTest: liveResult,
            testing: Boolean(liveTask),
            requests: capture.network(),
            contracts: capture.contracts(),
            dom: surveyTask ? null : await capture.dom(),
            survey: survey?.map(({ name, dom, error }) => ({
              name,
              error,
              nodeCount: dom?.nodes.length,
              truncated: dom?.truncated,
              selectors: [
                ...new Set(
                  dom?.nodes.flatMap((node) =>
                    node.attributes["data-testid"]
                      ? [node.attributes["data-testid"]]
                      : [],
                  ) ?? [],
                ),
              ],
            })),
            surveying: Boolean(surveyTask),
          }
        : { requests: [], dom: null };
    if (operation === "stop") {
      if (surveyTask) await surveyTask;
      if (liveTask) await liveTask;
      liveResult = null;
      if (capture) await capture.detach();
      survey = null;
      capture = undefined;
      return { active: false };
    }
    throw new Error("Unsupported operation");
  } finally {
    busy = false;
  }
}
const server = createServer((client) => {
  let input = "";
  let handled = false;
  client.setTimeout(10000, () => client.destroy());
  client.on("error", () => client.destroy());
  client.on("data", async (chunk) => {
    if (handled) return;
    input += chunk.toString("utf8");
    if (input.length > 128) return client.destroy();
    if (!input.includes("\n")) return;
    handled = true;
    try {
      const result = await dispatch(input.trim());
      client.end(JSON.stringify({ result }) + "\n");
    } catch {
      client.end(JSON.stringify({ error: "Capture operation failed" }) + "\n");
    }
  });
});
await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(socket, resolve);
});
await chmod(socket, 0o600);
async function shutdown() {
  server.close();
  try {
    if (capture) await capture.detach();
  } finally {
    await registry.close();
    process.exit(0);
  }
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
