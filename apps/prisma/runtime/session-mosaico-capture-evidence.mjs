const booleanFields = Object.freeze(['video', 'photo', 'retweet', 'reply', 'quote']);

const metricFields = Object.freeze(['likes', 'retweets']);

const fields = Object.freeze([...booleanFields, ...metricFields, 'authorId']);

const sources = new Set(['dom', 'authorized-metadata']);

function validId(value) {
  return typeof value === 'string' && /^\d{1,30}$/.test(value);
}

function validValue(field, value) {
  if (field === 'authorId') {
    return validId(value);
  }

  if (booleanFields.includes(field)) {
    return typeof value === 'boolean';
  }

  return Number.isSafeInteger(value) && value >= 0;
}

function validateObservation({ id, source, observedAt, metadata }) {
  if (
    !validId(id) ||
    !sources.has(source) ||
    !Number.isSafeInteger(observedAt) ||
    observedAt < 0 ||
    !metadata ||
    typeof metadata !== 'object' ||
    Array.isArray(metadata)
  ) {
    throw new Error('INVALID_EVIDENCE');
  }

  const entries = Object.entries(metadata);

  for (const [field, value] of entries) {
    if (!fields.includes(field)) {
      throw new Error('UNKNOWN_EVIDENCE_FIELD');
    }

    if (value !== null && !validValue(field, value)) {
      throw new Error('INVALID_EVIDENCE_VALUE');
    }
  }

  return entries;
}

function collectObservationUpdates(post, entries, { source, observedAt }) {
  const updates = [];

  for (const [field, value] of entries) {
    if (value === null) continue;

    const records = post.fields.get(field) ?? [];

    if (metricFields.includes(field)) {
      const latest = records.length ? Math.max(...records.map((record) => record.observedAt)) : -1;

      if (observedAt < latest) continue;

      const current = observedAt > latest ? [] : records;

      const duplicate = current.some(
        (record) =>
          record.source === source && record.value === value && record.observedAt === observedAt,
      );

      if (duplicate) continue;

      updates.push([field, [...current, { value, source, observedAt }]]);

      continue;
    }

    const duplicate = records.some((record) => record.source === source && record.value === value);

    if (duplicate) continue;

    updates.push([field, [...records, { value, source, observedAt }]]);
  }

  return updates;
}

export function createEvidenceMerger({ maxPosts = 200, maxObservations = 32 } = {}) {
  if (
    !Number.isSafeInteger(maxPosts) ||
    maxPosts < 1 ||
    maxPosts > 1000 ||
    !Number.isSafeInteger(maxObservations) ||
    maxObservations < 1 ||
    maxObservations > 128
  ) {
    throw new Error('INVALID_EVIDENCE_LIMIT');
  }

  const posts = new Map();

  function ingest({ id, source, observedAt, metadata } = {}) {
    const entries = validateObservation({
      id,
      source,
      observedAt,
      metadata,
    });

    if (!posts.has(id)) {
      if (posts.size >= maxPosts) {
        return {
          accepted: false,
          reason: 'POST_LIMIT',
        };
      }

      posts.set(id, {
        observations: 0,
        fields: new Map(),
      });
    }

    const post = posts.get(id);

    const updates = collectObservationUpdates(post, entries, { source, observedAt });

    // Repeated observations do not consume capacity.
    if (!updates.length) {
      return { accepted: true };
    }

    if (post.observations >= maxObservations) {
      return {
        accepted: false,
        reason: 'OBSERVATION_LIMIT',
      };
    }

    post.observations++;

    for (const [field, records] of updates) {
      post.fields.set(field, records);
    }

    return {
      accepted: true,
    };
  }

  function resolve(id) {
    if (!validId(id)) {
      throw new Error('INVALID_POST_ID');
    }

    const post = posts.get(id);

    if (!post) return null;

    const metadata = {};
    const provenance = {};
    const conflicts = [];

    for (const field of fields) {
      const records = post.fields.get(field) ?? [];

      metadata[field] = null;
      provenance[field] = [];

      if (!records.length) {
        if (field === 'authorId') {
          delete metadata[field];
          delete provenance[field];
        }
        continue;
      }

      let candidates = records;

      // Metrics change over time. Only compare observations
      // from the latest known timestamp.
      if (metricFields.includes(field)) {
        const latest = Math.max(...records.map((record) => record.observedAt));

        candidates = records.filter((record) => record.observedAt === latest);
      }

      const values = new Set(candidates.map((record) => record.value));

      provenance[field] = [...new Set(candidates.map((record) => record.source))].sort();

      if (values.size !== 1) {
        conflicts.push(field);
        continue;
      }

      metadata[field] = values.values().next().value;
    }

    return {
      id,
      metadata,
      provenance,
      conflicts,
      observations: post.observations,
    };
  }

  function list() {
    return [...posts.keys()].map(resolve);
  }

  return {
    ingest,
    resolve,
    list,
  };
}
