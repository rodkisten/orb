import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelemetry } from '../src/telemetry.ts';

test('preserves sync result and receiver', async () => {
  const spans = [];
  const telemetry = createTelemetry({
    sampleRate: 1,
    exportSpans: (batch) => spans.push(...batch),
  });
  const obj = {
    value: 42,
    read: telemetry.traced('read', function () {
      return this.value;
    }),
  };
  assert.equal(obj.read(), 42);
  await telemetry.flush();
  assert.equal(spans[0].status, 'ok');
});

test('preserves promise and error identity', async () => {
  const errors = [];
  const telemetry = createTelemetry({
    sampleRate: 1,
    exportSpans: () => {},
    captureError: (error) => errors.push(error),
  });
  const error = new Error('test');
  const promise = Promise.reject(error);
  assert.equal(
    telemetry.startSpan('async', () => promise),
    promise,
  );
  await assert.rejects(promise, (value) => value === error);
  assert.throws(
    () =>
      telemetry.startSpan('sync', () => {
        throw error;
      }),
    (value) => value === error,
  );
  assert.deepEqual(errors, [error, error]);
});

test('bounds queue and fails open', async () => {
  const telemetry = createTelemetry({
    sampleRate: 1,
    maxQueueSize: 1,
    exportSpans: () => {
      throw new Error('offline');
    },
  });
  telemetry.startSpan('one', () => 1);
  telemetry.startSpan('two', () => 2);
  await telemetry.flush();
  assert.deepEqual(telemetry.stats(), { queued: 0, dropped: 2, failures: 1 });
});

test('zero sampling produces no spans', () => {
  const telemetry = createTelemetry({ sampleRate: 0, exportSpans: () => {} });
  assert.equal(
    telemetry.startSpan('off', () => 7),
    7,
  );
  assert.equal(telemetry.stats().queued, 0);
});
