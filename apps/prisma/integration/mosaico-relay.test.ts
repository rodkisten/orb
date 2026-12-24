import { describe, expect, it, vi } from 'vitest';

import { checkCaptureRelayFence, runCaptureRelayTick } from './src/capture-relay-runtime';

function environment() {
  return {
    ENVIRONMENT: 'production',
    CAPTURE_RELAY_CONSUMER: 'enabled',
    RELAY: {
      fetch: vi.fn(async () => {
        throw new Error('EXTERNAL_HTTP_FORBIDDEN');
      }),
    },
    RELAY_TOKEN: 'isolated-fixture-token',
    DB: {
      prepare: vi.fn(() => {
        throw new Error('DATABASE_ACCESS_FORBIDDEN');
      }),
    },
  } as unknown as Parameters<typeof checkCaptureRelayFence>[0];
}

function dispatchResult() {
  return {
    claimed: 5,
    submitted: 3,
    reconciled: 2,
    sent: 2,
    failed: 0,
    uncertain: 0,
    deferred: 0,
    leaseLost: 0,
  };
}

describe('Prisma / Mosaico durable Relay boundary', () => {
  it.each([
    ['development', 'enabled'],
    ['development', 'disabled'],
    ['preview', 'enabled'],
    ['', 'enabled'],
  ])('blocks non-production consumer: %s / %s', async (name, consumer) => {
    const env = {
      ...environment(),
      ENVIRONMENT: name,
      CAPTURE_RELAY_CONSUMER: consumer,
    };

    const execute = vi.fn(async () => dispatchResult());

    expect(await runCaptureRelayTick(env, execute)).toEqual({
      code: 'SKIPPED',
      reason: 'ENVIRONMENT_BLOCKED',
    });

    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['disabled', '', undefined])(
    'requires explicit consumer activation: %s',
    async (consumer) => {
      const env = {
        ...environment(),
        CAPTURE_RELAY_CONSUMER: consumer,
      };

      const execute = vi.fn(async () => dispatchResult());

      expect(await runCaptureRelayTick(env, execute)).toEqual({
        code: 'SKIPPED',
        reason: 'CONSUMER_DISABLED',
      });

      expect(execute).not.toHaveBeenCalled();
    },
  );

  it('fails closed without Relay binding', () => {
    expect(
      checkCaptureRelayFence({
        ...environment(),
        RELAY: undefined,
      }),
    ).toEqual({
      allowed: false,
      code: 'BINDING_UNAVAILABLE',
    });
  });

  it.each(['', 'invalid token', 'x'.repeat(4097), undefined])(
    'fails closed with invalid Relay authentication',
    (token) => {
      expect(
        checkCaptureRelayFence({
          ...environment(),
          RELAY_TOKEN: token,
        }),
      ).toEqual({
        allowed: false,
        code: 'AUTH_UNAVAILABLE',
      });
    },
  );

  it('fails closed without database binding', () => {
    expect(
      checkCaptureRelayFence({
        ...environment(),
        DB: undefined,
      }),
    ).toEqual({
      allowed: false,
      code: 'DATABASE_UNAVAILABLE',
    });
  });

  it('bounds each dispatch tick to five jobs', async () => {
    const env = environment();
    const result = dispatchResult();
    const execute = vi.fn(async () => result);

    expect(await runCaptureRelayTick(env, execute)).toEqual({
      code: 'OK',
      dispatch: result,
    });

    expect(execute).toHaveBeenCalledExactlyOnceWith(env, 5);
    expect(env.RELAY?.fetch).not.toHaveBeenCalled();
    expect(env.DB?.prepare).not.toHaveBeenCalled();
  });

  it('sanitizes dispatcher failures', async () => {
    const execute = vi.fn(async () => {
      throw new Error('sensitive fixture response');
    });

    const result = await runCaptureRelayTick(environment(), execute);

    expect(result).toEqual({
      code: 'DISPATCH_FAILED',
    });

    expect(JSON.stringify(result)).not.toContain('sensitive');
  });
});
