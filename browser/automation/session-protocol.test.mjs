import test from 'node:test';
import assert from 'node:assert/strict';

import { createFrameReader, encodeFrame, validateRequest } from './session-protocol.mjs';

const sessionId = '11111111-1111-4111-8111-111111111111';

function request(operation, params = {}) {
  return {
    version: 1,
    id: 'test',
    operation,
    params,
  };
}

test('validates protocol envelope', () => {
  assert.deepEqual(validateRequest(request('health')), request('health'));
});

test('rejects unsupported protocol versions', () => {
  assert.throws(() =>
    validateRequest({
      ...request('health'),
      version: 2,
    }),
  );
});

test('rejects arbitrary operations', () => {
  assert.throws(() => validateRequest(request('evaluate')));
});

test('rejects arbitrary session actions', () => {
  assert.throws(() =>
    validateRequest(
      request('session.run', {
        sessionId,
        action: 'evaluate',
      }),
    ),
  );
});

test('requires a session identity', () => {
  assert.throws(() => validateRequest(request('session.status')));
});

test('rejects unsupported navigation', () => {
  for (const url of [
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@example.com',
  ]) {
    assert.throws(() =>
      validateRequest(
        request('session.run', {
          sessionId,
          action: 'navigate',
          url,
        }),
      ),
    );
  }
});

test('accepts bounded fill input', () => {
  const input = request('session.run', {
    sessionId,
    action: 'fill',
    selector: 'input',
    value: '',
  });

  assert.deepEqual(validateRequest(input), input);
});

test('rejects oversized fill input', () => {
  assert.throws(() =>
    validateRequest(
      request('session.run', {
        sessionId,
        action: 'fill',
        selector: 'input',
        value: 'x'.repeat(8193),
      }),
    ),
  );
});

test('reassembles fragmented UTF-8 frames', () => {
  const input = { value: 'Prisma 🦋' };
  const bytes = Buffer.from(encodeFrame(input));
  const reader = createFrameReader(1024);

  for (const byte of bytes.subarray(0, -1)) {
    assert.equal(reader.push(Buffer.from([byte])), null);
  }

  assert.deepEqual(reader.push(bytes.subarray(-1)), input);
});

test('rejects oversized frames', () => {
  const reader = createFrameReader(8);

  assert.throws(() => reader.push(Buffer.alloc(9)));
});

test('rejects malformed JSON', () => {
  const reader = createFrameReader(1024);

  assert.throws(() => reader.push('{\n'));
});

test('rejects multiple frames per connection', () => {
  const reader = createFrameReader(1024);

  assert.throws(() => reader.push('{}\n{}\n'));
});
