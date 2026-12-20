import { normalizeContract } from "./contract-registry.mjs";

const MAX_CHANGES = 32;

function keyDelta(before = [], after = []) {
  const added = after.filter((key) => !before.includes(key));
  const removed = before.filter((key) => !after.includes(key));

  return {
    added: added.slice(0, MAX_CHANGES),
    removed: removed.slice(0, MAX_CHANGES),
    addedCount: added.length,
    removedCount: removed.length,
  };
}

function schemaDelta(before, after) {
  if (!before || !after) {
    return {
      state: "unavailable",
      beforeAvailable: Boolean(before),
      afterAvailable: Boolean(after),
      changes: [],
      truncated: false,
    };
  }

  const changes = [];
  let count = 0;

  function record(path, kind, details = {}) {
    count++;
    if (changes.length < MAX_CHANGES) changes.push({ path, kind, ...details });
  }

  function visit(a, b, path) {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (!a || !b) {
      record(path, a ? "not-observed" : "newly-observed");
      return;
    }
    if (a.type !== b.type) {
      record(path, "type", { before: a.type, after: b.type });
      return;
    }
    if (Boolean(a.truncated) !== Boolean(b.truncated)) {
      record(path, "coverage", {
        before: Boolean(a.truncated),
        after: Boolean(b.truncated),
      });
    }
    if (a.type === "object") {
      for (const key of [
        ...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)]),
      ].sort()) {
        visit(a.fields[key], b.fields[key], [...path, key]);
      }
    }
    if (
      a.type === "array" &&
      JSON.stringify(a.items) !== JSON.stringify(b.items)
    ) {
      record(path, "array-variants");
    }
  }

  visit(before, after, []);

  return {
    state: count ? "changed" : "same",
    beforeAvailable: true,
    afterAvailable: true,
    changes,
    truncated: count > MAX_CHANGES,
  };
}

export function compareContracts(previous, next) {
  const before = normalizeContract(previous);
  const after = normalizeContract(next);
  if (
    !before ||
    !after ||
    before.operation !== after.operation ||
    before.method !== after.method
  )
    return null;

  const queryId =
    before.queryId === after.queryId
      ? null
      : { before: before.queryId, after: after.queryId };
  const endpointChanged = before.endpoint !== after.endpoint;
  const variables = keyDelta(before.variables, after.variables);
  const features = keyDelta(before.features, after.features);
  const fieldToggles = keyDelta(before.fieldToggles, after.fieldToggles);
  const response = schemaDelta(before.responseSchema, after.responseSchema);
  const requestChanged = Boolean(
    queryId ||
    endpointChanged ||
    [variables, features, fieldToggles].some(
      (delta) => delta.addedCount || delta.removedCount,
    ),
  );
  const schemaChanged = response.state === "changed";
  const classification = requestChanged
    ? schemaChanged
      ? "request-and-schema"
      : "request"
    : schemaChanged
      ? "schema"
      : response.beforeAvailable !== response.afterAvailable
        ? "schema-availability"
        : "unchanged";

  return {
    classification,
    requestChanged,
    queryId,
    endpointChanged,
    variables,
    features,
    fieldToggles,
    response,
  };
}

export function contractKey({ operation, method = "GET" } = {}) {
  if (
    typeof operation !== "string" ||
    !/^[A-Za-z_]\w{0,99}$/.test(operation) ||
    !["GET", "POST"].includes(method)
  )
    throw new RangeError("Invalid contract identity");
  return method + ":" + operation;
}

export function validFingerprint(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}
