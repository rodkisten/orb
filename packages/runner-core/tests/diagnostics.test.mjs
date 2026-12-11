import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyRunnerError } from '../src/diagnostics.mjs';

test('diagnostics expose stable codes without raw error messages', () => {
  assert.deepEqual(classifyRunnerError(new Error('Git checkout failed')), {
    code: 'checkout_failed',
    type: 'Error',
  });
  assert.deepEqual(classifyRunnerError(new Error('secret-bearing detail')), {
    code: 'execution_unconfirmed',
    type: 'Error',
  });
});
