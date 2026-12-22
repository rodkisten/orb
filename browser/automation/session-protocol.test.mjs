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

test('rejects malformed semantic references', () => {
  for (const ref of [null, 1, [], ['e1'], 'e0', 'e1000']) {
    assert.throws(() =>
      validateRequest(
        request('session.run', {
          sessionId,
          action: 'click',
          ref,
          token: sessionId,
        }),
      ),
    );
  }
});

test('rejects semantic references mixed with selectors', () => {
  assert.throws(() =>
    validateRequest(
      request('session.run', {
        sessionId,
        action: 'click',
        ref: 'e1',
        token: sessionId,
        selector: 'button',
      }),
    ),
  );
});

test('rejects semantic references without valid tokens', () => {
  assert.throws(() =>
    validateRequest(
      request('session.run', {
        sessionId,
        action: 'click',
        ref: 'e1',
        token: 'invalid',
      }),
    ),
  );
});

test('rejects snapshot tokens without references', () => {
  assert.throws(() =>
    validateRequest(
      request('session.run', {
        sessionId,
        action: 'click',
        selector: 'button',
        token: sessionId,
      }),
    ),
  );
});

test('accepts valid semantic references', () => {
  const input = request('session.run', {
    sessionId,
    action: 'click',
    ref: 'e1',
    token: sessionId,
  });

  assert.deepEqual(validateRequest(input), input);
});

test('validates bounded persistent scroll', () => {
  const input = request('session.run', {
    sessionId,
    action: 'scroll',
    deltaY: 3500,
  });

  assert.deepEqual(validateRequest(input), input);

  for (const deltaY of [4097, -4097, 1.5, '100', undefined]) {
    assert.throws(() => validateRequest({ ...input, params: { ...input.params, deltaY } }));
  }
});

test('network.start requires exactly one of sessionId or tabId', () => {
  assert.doesNotThrow(() => validateRequest(request('network.start', { sessionId })));
  assert.doesNotThrow(() => validateRequest(request('network.start', { tabId: 'abc-123' })));
  assert.throws(() => validateRequest(request('network.start', {})), /exactly one/);
  assert.throws(
    () => validateRequest(request('network.start', { sessionId, tabId: 'abc' })),
    /exactly one/,
  );
  assert.throws(
    () => validateRequest(request('network.start', { sessionId: 'not-a-uuid' })),
    /session identity/,
  );
});

test('network.start rejects unsafe tab ids', () => {
  assert.throws(
    () => validateRequest(request('network.start', { tabId: '../etc/passwd' })),
    /tab identity/,
  );
});

test('session.batch validates session id and bounded steps', () => {
  assert.doesNotThrow(() =>
    validateRequest(
      request('session.batch', {
        sessionId,
        steps: [
          { action: 'navigate', url: 'https://example.com' },
          { action: 'wait', ms: 500 },
          { action: 'scroll', deltaY: 100 },
          { action: 'activate' },
          { action: 'snapshot' },
        ],
      }),
    ),
  );
  // Missing session identity.
  assert.throws(() => validateRequest(request('session.batch', { steps: [] })));
  // Empty and oversized batches.
  assert.throws(() => validateRequest(request('session.batch', { sessionId, steps: [] })));
  assert.throws(() =>
    validateRequest(
      request('session.batch', {
        sessionId,
        steps: Array.from({ length: 33 }, () => ({ action: 'activate' })),
      }),
    ),
  );
});

test("Mosaico capture accepts only an owned session and known source", () => {
  const valid = request("mosaico.capture.run", {
    sessionId,
    accountId: "100",
    sourceId: "list:42",
  });
  assert.deepEqual(validateRequest(valid), valid);
  for (const params of [
    { ...valid.params, sourceId: "../../relay" },
    { ...valid.params, accountId: "not-numeric" },
    { ...valid.params, javascript: "unexpected" },
    { accountId: "100", sourceId: "likes" },
  ]) {
    assert.throws(
      () => validateRequest(request("mosaico.capture.run", params)),
      /capture source identity/,
    );
  }
});

test('session.batch rejects element-targeted and unsafe steps', () => {
  assert.throws(() =>
    validateRequest(
      request('session.batch', {
        sessionId,
        steps: [{ action: 'click', ref: 'e1', token: sessionId }],
      }),
    ),
  );
  assert.throws(() =>
    validateRequest(
      request('session.batch', {
        sessionId,
        steps: [{ action: 'navigate', url: 'javascript:alert(1)' }],
      }),
    ),
  );
  assert.throws(() =>
    validateRequest(
      request('session.batch', {
        sessionId,
        steps: [{ action: 'scroll', deltaY: 999999 }],
      }),
    ),
  );
});
