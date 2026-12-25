import { connectPage } from "./x3-cdp.mjs";
import { resolveMosaicoContract } from "./session-mosaico-contracts.mjs";
import { xListPageOperation } from "./session-mosaico-browser.mjs";

const id = (value) => typeof value === "string" && /^\d{1,30}$/.test(value);
const uuid = (value) =>
  typeof value === "string" &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
const readCodes = new Set([
  "ACCOUNT_MISMATCH",
  "ORIGIN_MISMATCH",
  "CLIENT_UNAVAILABLE",
  "CONTRACT_DRIFT",
  "LEASE_LOST",
  "MUTATION_UNCERTAIN",
  "TRANSPORT_UNAVAILABLE",
  "UPSTREAM_REJECTED",
  "GRAPHQL_REJECTED",
  "INVALID_RESPONSE",
  "OWNERSHIP_UNCONFIRMED",
  "PAGINATION_UNCONFIRMED",
]);

export function validateMosaicoParams(action, params) {
  const keys =
    action === "identity"
      ? ["sessionId"]
      : [
          "sessionId",
          "accountId",
          "listId",
          "userId",
          ...(action === "add" ? ["operationId", "leaseToken"] : []),
        ];

  return (
    ["identity", "inspect", "add"].includes(action) &&
    Object.keys(params).length === keys.length &&
    keys.every((key) => Object.hasOwn(params, key)) &&
    uuid(params.sessionId) &&
    (action === "identity" ||
      [params.accountId, params.listId, params.userId].every(id)) &&
    (action !== "add" || (uuid(params.operationId) && uuid(params.leaseToken)))
  );
}

function cleanResult(value, action) {
  const code = value?.code;
  const until =
    Number.isSafeInteger(value?.until) && value.until >= 0 ? value.until : 0;

  if (code === "RATE_LIMITED" && until > Date.now()) return { code, until };

  if (code === "OK" && action === "identity" && id(value.accountId))
    return { code, accountId: value.accountId };

  if (
    code === "OK" &&
    action === "membership" &&
    typeof value.owned === "boolean" &&
    typeof value.member === "boolean"
  )
    return { code, owned: value.owned, member: value.member, until };

  if (code === "ACKNOWLEDGED" && action === "add") return { code, until };

  return {
    code: readCodes.has(code)
      ? code
      : action === "add"
        ? "MUTATION_UNCERTAIN"
        : "INVALID_RESPONSE",
  };
}

export async function getTargets() {
  const response = await fetch("http://127.0.0.1:9222/json/list", {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
  });

  if (!response.ok) throw new Error("TRANSPORT_UNAVAILABLE");

  return response.json();
}

export function selectTarget(targets, tabId) {
  return (
    Array.isArray(targets) &&
    /^[\w-]{1,128}$/.test(tabId) &&
    targets.find((target) => {
      try {
        return (
          target.id === tabId &&
          target.type === "page" &&
          target.webSocketDebuggerUrl ===
            "ws://127.0.0.1:9222/devtools/page/" + tabId &&
          ["https://x.com", "https://twitter.com"].includes(
            new URL(target.url).origin,
          )
        );
      } catch {
        return false;
      }
    })
  );
}

export function createMosaicoListDomain({
  daemon,
  registry,
  authorize,
  fetchTargets = getTargets,
  connect = connectPage,
}) {
  if (typeof authorize !== "function" || !registry)
    throw new Error("SERVICE_UNAVAILABLE");

  async function run(action, params) {
    if (!validateMosaicoParams(action, params))
      return { code: "INVALID_REQUEST" };

    let writing = false;

    try {
      const tabId = await daemon.tabId(params.sessionId);

      return await daemon.run(params.sessionId, async (_page, signal) => {
        signal.throwIfAborted();

        const target = selectTarget(await fetchTargets(), tabId);

        if (!target) return { code: "ORIGIN_MISMATCH" };

        const cdp = await connect(target, { timeoutMs: 90000 });

        try {
          async function evaluate(input) {
            signal.throwIfAborted();

            const result = await cdp.send("Runtime.evaluate", {
              expression:
                "(" +
                xListPageOperation.toString() +
                ")(" +
                JSON.stringify(input) +
                ")",
              awaitPromise: true,
              returnByValue: true,
            });

            signal.throwIfAborted();

            return cleanResult(result?.result?.value, input.action);
          }

          const identity = await evaluate({ action: "identity" });

          if (identity.code !== "OK") return identity;

          if (action === "identity") {
            await resolveMosaicoContract(registry, "membership");
            await resolveMosaicoContract(registry, "add");

            return ["development", "production"].includes(authorize.environment)
              ? { ...identity, environment: authorize.environment }
              : identity;
          }

          if (identity.accountId !== params.accountId)
            return { code: "ACCOUNT_MISMATCH" };

          const scope = {
            accountId: params.accountId,
            listId: params.listId,
            userId: params.userId,
          };
          const membership = await resolveMosaicoContract(
            registry,
            "membership",
          );
          const current = await evaluate({
            ...scope,
            action: "membership",
            contract: membership,
          });

          if (action === "inspect" || current.code !== "OK") return current;

          if (!current.owned) return { code: "OWNERSHIP_UNCONFIRMED" };

          if (current.member)
            return { code: "ACKNOWLEDGED", until: current.until };

          if (current.until > Date.now())
            return { code: "RATE_LIMITED", until: current.until };

          const contract = await resolveMosaicoContract(registry, "add");
          const leaseUntil = await authorize(params);

          signal.throwIfAborted();

          if (
            !Number.isSafeInteger(leaseUntil) ||
            leaseUntil <= Date.now() + 5000
          ) {
            return { code: "LEASE_LOST" };
          }

          writing = true;

          return await evaluate({
            ...scope,
            action: "add",
            contract,
            leaseUntil,
          });
        } finally {
          cdp.close();
        }
      });
    } catch (error) {
      if (writing) return { code: "MUTATION_UNCERTAIN" };

      return {
        code: ["CONTRACT_UNAVAILABLE", "CONTRACT_DRIFT", "LEASE_LOST"].includes(
          error?.message,
        )
          ? error.message
          : "TRANSPORT_UNAVAILABLE",
      };
    }
  }

  return { run };
}
