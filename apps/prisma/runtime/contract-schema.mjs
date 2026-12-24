// Durable response schemas are intentionally coarser than live capture schemas.
// Unknown field names may be account IDs or other dynamic private keys.
const fields = new Set([
  'data',
  'user_result',
  'user_results',
  'tweet_results',
  'list_results',
  'timeline_response',
  'timeline_timeline',
  'moduleItems',
  'item',
  'entryId',
  'sortIndex',
  'rest_id',
  'media_results',
  'extended_entities',
  'errors',
  'extensions',
  'result',
  'results',
  'timeline',
  'timeline_v2',
  'instructions',
  'entries',
  'entry',
  'content',
  'itemContent',
  'items',
  'cursor',
  'cursorType',
  'value',
  'type',
  '__typename',
  'user',
  'tweet',
  'list',
  'legacy',
  'core',
  'media',
  'entities',
  'count',
  'success',
  'status',
  'code',
  'message',
  'notification',
  'notifications',
  'badge_count',
  'unread_count',
]);
const scalarTypes = new Set(['null', 'number', 'string', 'boolean', 'unknown']);

export function normalizeResponseSchema(input, depth = 0, budget = { left: 512 }) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  if (--budget.left < 0 || depth >= 12) return { type: 'unknown', truncated: true };
  const { type } = input;
  if (scalarTypes.has(type)) {
    return input.truncated === true ? { type, truncated: true } : { type };
  }
  if (type === 'object') {
    const source = input.fields;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
    const keys = Object.keys(source)
      .filter((key) => fields.has(key))
      .sort();
    return {
      type,
      fields: Object.fromEntries(
        keys
          .slice(0, 24)
          .map((key) => [
            key,
            normalizeResponseSchema(source[key], depth + 1, budget) ?? { type: 'unknown' },
          ]),
      ),
      truncated:
        input.truncated === true || keys.length > 24 || keys.length !== Object.keys(source).length,
    };
  }
  if (type === 'array' && Array.isArray(input.items)) {
    const variants = new Map();
    for (const item of input.items.slice(0, 4)) {
      const schema = normalizeResponseSchema(item, depth + 1, budget) ?? { type: 'unknown' };
      variants.set(JSON.stringify(schema), schema);
    }
    return {
      type,
      items: [...variants.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, schema]) => schema),
      truncated: input.truncated === true || input.items.length > 4,
    };
  }
  return null;
}
