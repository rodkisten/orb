import { normalizeContract } from './contract-registry.mjs';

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
      state: 'unavailable',
      beforeAvailable: Boolean(before),
      afterAvailable: Boolean(after),
      changes: [],
      truncated: false,
      uncertain: true,
      breaking: false,
    };
  }

  const changes = [];
  let count = 0;
  let uncertain = false;
  let breaking = false;

  function record(path, kind, details = {}) {
    const { uncertain: isUncertain, breaking: isBreaking, ...rest } = details;
    count++;
    if (isUncertain) uncertain = true;
    if (isBreaking) breaking = true;
    if (changes.length < MAX_CHANGES) {
      changes.push({
        path,
        kind,
        ...rest,
        ...(isUncertain ? { uncertain: true } : {}),
      });
    }
  }

  function visit(a, b, path, beforePartial = false, afterPartial = false) {
    if (JSON.stringify(a) === JSON.stringify(b)) return;
    if (!a || !b) {
      const missingBefore = !a;
      const incomplete = missingBefore ? beforePartial : afterPartial;
      record(path, missingBefore ? 'newly-observed' : 'not-observed', {
        uncertain: incomplete,
        breaking: !missingBefore && !incomplete,
      });
      return;
    }
    const partial = beforePartial || afterPartial || Boolean(a.truncated) || Boolean(b.truncated);
    if (a.type !== b.type) {
      record(path, 'type', {
        before: a.type,
        after: b.type,
        uncertain: partial || a.type === 'unknown' || b.type === 'unknown',
        breaking: !partial && a.type !== 'unknown' && b.type !== 'unknown',
      });
      return;
    }
    if (Boolean(a.truncated) !== Boolean(b.truncated)) {
      record(path, 'coverage', {
        before: Boolean(a.truncated),
        after: Boolean(b.truncated),
        uncertain: true,
      });
    }
    if (a.type === 'object') {
      const keys = [...new Set([...Object.keys(a.fields), ...Object.keys(b.fields)])].sort();
      for (const key of keys) {
        visit(
          a.fields[key],
          b.fields[key],
          [...path, key],
          beforePartial || Boolean(a.truncated),
          afterPartial || Boolean(b.truncated),
        );
      }
    }
    if (a.type === 'array') {
      const beforeItems = a.items ?? [];
      const afterItems = b.items ?? [];
      if (JSON.stringify(beforeItems) === JSON.stringify(afterItems)) return;
      if (beforeItems.length === 1 && afterItems.length === 1) {
        visit(beforeItems[0], afterItems[0], [...path, 'items'], partial, partial);
      } else {
        record(path, 'array-variants', { uncertain: true });
      }
    }
  }

  visit(before, after, []);
  return {
    state: count ? 'changed' : 'same',
    beforeAvailable: true,
    afterAvailable: true,
    changes,
    truncated: count > MAX_CHANGES,
    uncertain: uncertain || count > MAX_CHANGES,
    breaking,
  };
}

export function compareContracts(previous, next) {
  const before = normalizeContract(previous);
  const after = normalizeContract(next);
  if (!before || !after || before.operation !== after.operation || before.method !== after.method)
    return null;

  const queryId = before.queryId === after.queryId
    ? null
    : { before: before.queryId, after: after.queryId };
  const endpointChanged = before.endpoint !== after.endpoint;
  const variables = keyDelta(before.variables, after.variables);
  const features = keyDelta(before.features, after.features);
  const fieldToggles = keyDelta(before.fieldToggles, after.fieldToggles);
  const response = schemaDelta(before.responseSchema, after.responseSchema);
  const requestChanged = Boolean(queryId || endpointChanged ||
    [variables, features, fieldToggles].some((delta) => delta.addedCount || delta.removedCount));
  const schemaChanged = response.state === "changed";
  const classification = requestChanged
    ? schemaChanged
      ? 'request-and-schema'
      : 'request'
    : schemaChanged
      ? 'schema'
      : response.beforeAvailable !== response.afterAvailable
        ? 'schema-availability'
        : 'unchanged';

  return { classification, requestChanged, queryId, endpointChanged, variables, features, fieldToggles, response };
}

export function contractKey({ operation, method = 'GET' } = {}) {
  if (
    typeof operation !== 'string' ||
    !/^[A-Za-z_]\w{0,99}$/.test(operation) ||
    !['GET', 'POST'].includes(method)
  )
    throw new RangeError('Invalid contract identity');
  return method + ':' + operation;
}

export function validFingerprint(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}
