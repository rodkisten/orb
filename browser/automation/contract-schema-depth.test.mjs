import test from 'node:test';
import assert from 'node:assert/strict';
import { inferSchema } from './schema-inference.mjs';
import { normalizeResponseSchema } from './contract-schema.mjs';

test('retains nested known timeline fields without private dynamic keys', () => {
  const schema = normalizeResponseSchema(
    inferSchema(
      {
        data: {
          user: {
            result: {
              timeline: {
                instructions: [{ entries: [{ content: { itemContent: true } }] }],
              },
              privateAccountKey: 'secret',
            },
          },
        },
      },
      { maxDepth: 12 },
    ),
  );
  const result = schema.fields.data.fields.user.fields.result;
  assert.equal(
    result.fields.timeline.fields.instructions.items[0].fields.entries.items[0].fields.content
      .fields.itemContent.type,
    'boolean',
  );
  assert.equal(result.fields.privateAccountKey, undefined);
  assert.equal(result.truncated, true);
  assert.doesNotMatch(JSON.stringify(schema), /secret|privateAccountKey/);
});
