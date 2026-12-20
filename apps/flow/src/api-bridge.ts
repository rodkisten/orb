import type {
  CommitJournalInput,
  DeployOutput,
  GateOutput,
  PublishOutput,
} from "./contracts.ts";

// Bridge from the durable workflow (VPS) to the Orb API (Cloudflare Worker,
// behind Access). The API remains the owner of GitHub operations, quality
// gates, CAS publication and deploy. This bridge only orchestrates them with
// durability. Implementations must be idempotent: a step may be retried after a
// crash, and must never blindly repeat a mutation whose outcome is unknown.
export interface FlowApiBridge {
  // Prepare the candidate, run quality gates bound to the exact SHA.
  gate(input: CommitJournalInput, signal: AbortSignal): Promise<GateOutput>;
  // Publish the validated candidate with CAS; confirm reachability.
  publish(
    input: CommitJournalInput,
    gate: GateOutput,
    signal: AbortSignal,
  ): Promise<PublishOutput>;
  // Trigger the authorized deploy and confirm the deployed version + smoke.
  deploy(
    input: CommitJournalInput,
    published: PublishOutput,
    signal: AbortSignal,
  ): Promise<DeployOutput>;
}

export interface FlowBridgeConfig {
  url: string;
  token: string;
  accessId?: string;
  accessSecret?: string;
}

class BridgeError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}

function assertHttps(url: string): void {
  const parsed = new URL(url);

  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    throw new Error("Flow bridge requires an https URL without credentials");
}

export function createHttpFlowApiBridge(
  config: FlowBridgeConfig,
): FlowApiBridge {
  if (!config.token || config.token.length < 32)
    throw new Error("Flow bridge token required");

  async function call<T>(
    path: string,
    body: unknown,
    signal: AbortSignal,
  ): Promise<T> {
    assertHttps(config.url);

    const target = new URL(path, config.url);

    if (target.origin !== new URL(config.url).origin)
      throw new Error("Flow bridge endpoint escaped origin");

    const headers = new Headers({
      Authorization: "Bearer " + config.token,
      "Content-Type": "application/json",
    });

    if (config.accessId && config.accessSecret) {
      headers.set("CF-Access-Client-Id", config.accessId);
      headers.set("CF-Access-Client-Secret", config.accessSecret);
    }

    let response: Response;

    try {
      response = await fetch(target, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        redirect: "manual",
        signal,
      });
    } catch (error) {
      // Transport failures are retryable (network, timeout, 5xx upstream).
      throw new BridgeError("FLOW_BRIDGE_TRANSPORT", 0, true);
    }

    if (!response.ok) {
      const retryable = response.status >= 500 || response.status === 429;

      let code = "FLOW_BRIDGE_HTTP_" + response.status;

      try {
        const value = (await response.json()) as { code?: unknown };

        if (typeof value.code === "string" && /^[A-Z0-9_]+$/.test(value.code))
          code = value.code;
      } catch {
        // non-JSON error body; keep the HTTP-derived code
      }

      throw new BridgeError(code, response.status, retryable);
    }

    return (await response.json()) as T;
  }

  async function poll<T>(
    path: string,
    body: unknown,
    input: CommitJournalInput,
    signal: AbortSignal,
    pending: readonly string[],
    stage: "GATE" | "DEPLOY",
    budget: number,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(
      Math.min(input.deadlineSeconds * 1000, budget),
    );
    const combined = AbortSignal.any([signal, timeout]);

    try {
      while (true) {
        combined.throwIfAborted();

        try {
          return await call<T>(path, body, combined);
        } catch (error) {
          if (
            !(error instanceof BridgeError) ||
            error.status !== 503 ||
            !pending.includes(error.code)
          )
            throw error;

          await new Promise<void>((resolve, reject) => {
            const abort = () => {
              clearTimeout(timer);
              reject(combined.reason);
            };
            const timer = setTimeout(() => {
              combined.removeEventListener("abort", abort);
              resolve();
            }, 1000);

            combined.addEventListener("abort", abort, { once: true });

            if (combined.aborted) abort();
          });
        }
      }
    } catch (error) {
      if (signal.aborted) throw signal.reason;

      if (timeout.aborted)
        throw new BridgeError("FLOW_" + stage + "_DEADLINE", 408, false);

      throw error;
    }
  }

  return {
    gate: (input, signal) =>
      poll<GateOutput>(
        "/flow/commit/gate",
        input,
        input,
        signal,
        [
          "FLOW_PREPARATION_PENDING",
          "ORB_QUALITY_GATE_FORMAT_PENDING",
          "ORB_QUALITY_GATE_FORMAT_APPLIED",
          "ORB_QUALITY_GATE_PENDING",
        ],
        "GATE",
        18 * 60 * 1000,
      ),
    publish: (input, gate, signal) =>
      call<PublishOutput>("/flow/commit/publish", { input, gate }, signal),
    deploy: (input, published, signal) =>
      poll<DeployOutput>(
        "/flow/commit/deploy",
        { input, published },
        input,
        signal,
        ["FLOW_DEPLOY_PENDING"],
        "DEPLOY",
        13 * 60 * 1000,
      ),
  };
}

export { BridgeError };
