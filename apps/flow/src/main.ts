import { pathToFileURL } from "node:url";
import Hatchet from "@hatchet-dev/typescript-sdk";
import { createHttpFlowApiBridge, type FlowApiBridge } from "./api-bridge.ts";
import { buildCommitJournalWorkflow } from "./commit-journal-workflow.ts";
import { createFlowServer, type FlowCommitWorkflow } from "./server.ts";

// Orb Flow worker entrypoint (VPS).
//
// Connects to the self-hosted Hatchet engine and exposes a bounded control
// plane (submit/status/logs/list/cancel/retry/health) that the Cloudflare API
// proxies. Submitting returns the workflow run id immediately; durability and
// continuation are owned by the engine, not the client.

export interface FlowWorkerConfig {
  workerName: string;
  slots: number;
  port: number;
  token: string;
}

export interface FlowWorker {
  start(): Promise<void>;
  stop(): Promise<void>;
}

// Validate the control-plane token (separate from the Hatchet SDK token, which
// the SDK reads from HATCHET_CLIENT_TOKEN). Must be at least 32 chars.
export function readWorkerConfig(env: NodeJS.ProcessEnv): FlowWorkerConfig {
  const token = env.ORB_FLOW_TOKEN ?? "";
  const port = Number(env.ORB_FLOW_PORT ?? 8790);
  const slots = Number(env.ORB_FLOW_SLOTS ?? 4);

  if (token.length < 32) throw new Error("ORB_FLOW_TOKEN must be >= 32 chars");

  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error("Invalid ORB_FLOW_PORT");

  if (!Number.isInteger(slots) || slots < 1 || slots > 32)
    throw new Error("Invalid ORB_FLOW_SLOTS");

  return {
    workerName: env.ORB_FLOW_WORKER_NAME ?? "orb-flow",
    slots,
    port,
    token,
  };
}

function bridgeFromEnv(env: NodeJS.ProcessEnv): FlowApiBridge {
  const url = env.ORB_FLOW_API_URL ?? "";
  const token = env.ORB_FLOW_API_TOKEN ?? "";

  if (!url || !token)
    throw new Error("ORB_FLOW_API_URL and ORB_FLOW_API_TOKEN are required");

  return createHttpFlowApiBridge({
    url,
    token,
    accessId: env.ORB_FLOW_ACCESS_ID,
    accessSecret: env.ORB_FLOW_ACCESS_SECRET,
  });
}

export async function startFlowWorker(
  env: NodeJS.ProcessEnv = process.env,
): Promise<FlowWorker> {
  const config = readWorkerConfig(env);
  const bridge = bridgeFromEnv(env);
  const client = Hatchet.init();
  const built = buildCommitJournalWorkflow(
    client as unknown as Parameters<typeof buildCommitJournalWorkflow>[0],
    bridge,
  );
  const worker = await client.worker(config.workerName, {
    slots: config.slots,
  });

  await worker.registerWorkflow(built.declaration as never);

  const server = createFlowServer({
    runs: {
      getStatus: (runId) => client.runs.get_status(runId),
      cancel: (runId) =>
        client.runs.cancel({ ids: [runId] }).then(() => undefined),
      list: (limit) => client.runs.list({ limit }),
    },
    workflows: { commit: built.declaration as unknown as FlowCommitWorkflow },
    token: config.token,
    log: (event) => console.info(JSON.stringify(event)),
  });

  let started = false;

  return {
    async start() {
      if (started) return;

      started = true;
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(config.port, "127.0.0.1", resolve);
      });

      try {
        await worker.start();
      } catch (error) {
        server.close();
        started = false;

        throw error;
      }
    },
    async stop() {
      if (!started) return;

      started = false;

      try {
        await worker.stop();
      } finally {
        server.close();
      }
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const handle = await startFlowWorker();

  let shuttingDown = false;

  const shutdown = () => {
    if (shuttingDown) return;

    shuttingDown = true;
    void handle.stop().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };

  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  await handle.start();
}
