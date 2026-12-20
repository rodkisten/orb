import { createHash } from "node:crypto";
import { normalizeResponseSchema } from "./contract-schema.mjs";

const VERSION = 1;
const identifier = /^[\w.-]{1,100}$/;
const operationName = /^[A-Za-z_]\w{0,99}$/;
const methods = new Set(["GET", "POST"]);
const hosts = new Set([
  "x.com",
  "www.x.com",
  "api.x.com",
  "twitter.com",
  "www.twitter.com",
  "api.twitter.com",
]);

function canonicalKeys(values) {
  if (!Array.isArray(values)) return [];
  return [
    ...new Set(
      values.filter(
        (value) => typeof value === "string" && identifier.test(value),
      ),
    ),
  ]
    .sort()
    .slice(0, 150);
}

export function normalizeContract(input) {
  if (!input || typeof input !== "object") return null;

  let endpoint;
  try {
    endpoint = new URL(input.endpoint);
  } catch {
    return null;
  }

  if (
    endpoint.protocol !== "https:" ||
    endpoint.username ||
    endpoint.password ||
    endpoint.port ||
    !hosts.has(endpoint.hostname) ||
    typeof input.operation !== "string" ||
    typeof input.queryId !== "string" ||
    !operationName.test(input.operation) ||
    !identifier.test(input.queryId ?? "") ||
    !methods.has(input.method)
  )
    return null;

  const suffix = `/graphql/${input.queryId}/${input.operation}`;
  const pathname = endpoint.pathname.replace(/\/$/, "");
  const allowed = [suffix, `/i/api${suffix}`, `/api${suffix}`];
  if (!allowed.includes(pathname)) return null;
  const expected = pathname;
  const fieldToggles = canonicalKeys(input.fieldToggles);
  const responseSchema = normalizeResponseSchema(input.responseSchema);

  return {
    operation: input.operation,
    queryId: input.queryId,
    endpoint: endpoint.origin + expected,
    method: input.method,
    variables: canonicalKeys(input.variables),
    features: canonicalKeys(input.features),
    ...(fieldToggles.length ? { fieldToggles } : {}),
    ...(responseSchema ? { responseSchema } : {}),
  };
}

export function contractFingerprint(input) {
  const contract = normalizeContract(input);
  if (!contract) return null;

  return createHash("sha256").update(JSON.stringify(contract)).digest("hex");
}

export function createContractRegistry({
  maxOperations = 256,
  maxVersions = 8,
  now = Date.now,
} = {}) {
  if (
    !Number.isSafeInteger(maxOperations) ||
    maxOperations < 1 ||
    maxOperations > 4096 ||
    !Number.isSafeInteger(maxVersions) ||
    maxVersions < 1 ||
    maxVersions > 64
  )
    throw new RangeError("Invalid registry limits");

  const operations = new Map();

  function observe(input) {
    const contract = normalizeContract(input);
    if (!contract) return null;

    const fingerprint = contractFingerprint(contract);
    const key = `${contract.method}:${contract.operation}`;
    const timestamp = now();

    let operation = operations.get(key);

    if (!operation) {
      operation = {
        key,
        revision: 0,
        latestFingerprint: null,
        versions: new Map(),
      };
    }

    const previous = operation.latestFingerprint;
    let version = operation.versions.get(fingerprint);
    const known = Boolean(version);

    if (!version) {
      version = {
        fingerprint,
        revision: ++operation.revision,
        firstSeen: timestamp,
        lastSeen: timestamp,
        observations: 0,
        contract,
      };
    }

    version.lastSeen = timestamp;
    version.observations = Math.min(
      Number.MAX_SAFE_INTEGER,
      version.observations + 1,
    );

    operation.versions.delete(fingerprint);
    operation.versions.set(fingerprint, version);
    operation.latestFingerprint = fingerprint;

    while (operation.versions.size > maxVersions) {
      operation.versions.delete(operation.versions.keys().next().value);
    }

    operations.delete(key);
    operations.set(key, operation);

    while (operations.size > maxOperations) {
      operations.delete(operations.keys().next().value);
    }

    return {
      fingerprint,
      revision: version.revision,
      known,
      drift: previous !== null && previous !== fingerprint,
    };
  }

  return {
    observe,
    snapshot() {
      return structuredClone({
        version: VERSION,
        operations: [...operations.values()].map(
          ({ versions, ...operation }) => ({
            ...operation,
            versions: [...versions.values()],
          }),
        ),
      });
    },
    clear() {
      operations.clear();
    },
  };
}
