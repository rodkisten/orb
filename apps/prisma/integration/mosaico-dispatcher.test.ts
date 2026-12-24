import { describe, expect, it, vi } from 'vitest';

import {
  createCaptureRelayDispatcher,
  type CaptureRelayStore,
} from './src/capture-relay-dispatcher';

import { createCaptureRelayClient } from './src/capture-relay-client';

import type { CaptureRelayJob } from './src/capture-relay-repository';

const remoteId = '10000000-0000-4000-8000-000000000001';
const destination = '-1001234567890';

function job(relayJobId: string | null = null) {
  return {
    account_id: '900000000000000001',
    tweet_id: '101',
    destination_id: destination,
    relay_job_id: relayJobId,
    attempts: 1,
    lease_token: 'fixture-lease',
    state: 'processing',
  } as unknown as CaptureRelayJob;
}

function storeFor(jobs: CaptureRelayJob[]) {
  const queue = [...jobs];

  return {
    claim: vi.fn(async () => queue.shift() ?? null),
    finish: vi.fn(async () => true),
    defer: vi.fn(async () => true),
  } satisfies CaptureRelayStore;
}

function remoteJob(status: 'queued' | 'sent' = 'queued', overrides: Record<string, unknown> = {}) {
  return {
    id: remoteId,
    url: 'https://x.com/i/status/101',
    destination,
    status,
    sentAt: status === 'sent' ? Date.now() : null,
    ...overrides,
  };
}

function accepted(overrides: Record<string, unknown> = {}) {
  return Response.json(
    {
      ok: true,
      accepted: true,
      destination,
      jobs: [remoteJob('queued', overrides)],
    },
    { status: 202 },
  );
}

function clientFor(handler: (request: Request) => Promise<Response>) {
  const fetch = vi.fn(async (request: Request) => {
    expect(new URL(request.url).origin).toBe('https://relay.internal');

    expect(request.method).toBe('POST');
    expect(request.redirect).toBe('manual');

    expect(request.headers.get('Authorization')).toBe('Bearer isolated-fixture-token');

    return handler(request);
  });

  const client = createCaptureRelayClient(
    { fetch } as unknown as Fetcher,
    'isolated-fixture-token',
  );

  return { client, fetch };
}

describe('Prisma / Mosaico Relay dispatcher', () => {
  it('submits new capture asynchronously', async () => {
    const capture = job();
    const store = storeFor([capture]);

    const { client, fetch } = clientFor(async (request) => {
      expect(new URL(request.url).pathname).toBe('/relay/queue');

      expect(await request.json()).toEqual({
        destination,
        items: [
          {
            url: 'https://x.com/i/status/101',
            action: 'manual',
          },
        ],
      });

      return accepted();
    });

    const dispatcher = createCaptureRelayDispatcher(store, client);

    const result = await dispatcher.run(5);

    expect(result.claimed).toBe(1);
    expect(result.submitted).toBe(1);
    expect(result.sent).toBe(0);
    expect(result.reconciled).toBe(0);

    expect(fetch).toHaveBeenCalledTimes(1);

    expect(store.finish).toHaveBeenCalledExactlyOnceWith(capture, remoteId, 'queued');
  });

  it('reconciles existing jobs without resubmission', async () => {
    const capture = job(remoteId);
    const store = storeFor([capture]);

    const { client, fetch } = clientFor(async (request) => {
      expect(new URL(request.url).pathname).toBe('/relay/queue/status');

      expect(await request.json()).toEqual({
        ids: [remoteId],
      });

      return Response.json({
        ok: true,
        jobs: [remoteJob('sent')],
        missing: [],
      });
    });

    const result = await createCaptureRelayDispatcher(store, client).run(5);

    expect(result.submitted).toBe(0);
    expect(result.reconciled).toBe(1);
    expect(result.sent).toBe(1);

    expect(fetch).toHaveBeenCalledTimes(1);

    expect(store.finish).toHaveBeenCalledExactlyOnceWith(capture, remoteId, 'sent');
  });

  it('stops immediately when persistence loses its lease', async () => {
    const store = storeFor([job(), job()]);
    store.finish.mockResolvedValue(false);

    const { client, fetch } = clientFor(async () => accepted());

    const result = await createCaptureRelayDispatcher(store, client).run(5);

    expect(result.claimed).toBe(1);
    expect(result.leaseLost).toBe(1);

    expect(store.claim).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.defer).not.toHaveBeenCalled();
  });

  it.each([
    { url: 'https://x.com/i/status/999' },
    { destination: '-1009999999999' },
    { status: 'sent', sentAt: null },
    { id: 'invalid-job-id' },
  ])('rejects inconsistent remote job identity', async (overrides) => {
    const store = storeFor([job()]);

    const { client } = clientFor(async () => {
      return accepted(overrides);
    });

    const result = await createCaptureRelayDispatcher(store, client).run(5);

    expect(result.submitted).toBe(0);
    expect(result.deferred).toBe(1);
    expect(store.finish).not.toHaveBeenCalled();
    expect(store.defer).toHaveBeenCalledTimes(1);
  });

  it('defers a rate-limited job without processing another', async () => {
    const store = storeFor([job(), job()]);

    const { client, fetch } = clientFor(async () => {
      return new Response(null, {
        status: 429,
        headers: {
          'Retry-After': '120',
        },
      });
    });

    const result = await createCaptureRelayDispatcher(store, client).run(5);

    expect(result.deferred).toBe(1);
    expect(result.claimed).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('does not dispatch when the circuit blocks claiming', async () => {
    const store = storeFor([job()]);

    const { client, fetch } = clientFor(async () => accepted());

    const guard = {
      beforeClaim: vi.fn(async () => false),
      onFailure: vi.fn(async () => false),
      onSuccess: vi.fn(async () => true),
    };

    const result = await createCaptureRelayDispatcher(store, client, guard).run(5);

    expect(result.claimed).toBe(0);
    expect(store.claim).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rechecks the circuit after acquiring a job', async () => {
    const store = storeFor([job()]);

    const { client, fetch } = clientFor(async () => accepted());

    const guard = {
      beforeClaim: vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
      onFailure: vi.fn(async () => false),
      onSuccess: vi.fn(async () => true),
    };

    const result = await createCaptureRelayDispatcher(store, client, guard).run(5);

    expect(result.claimed).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.finish).not.toHaveBeenCalled();
  });

  it('prevents overlapping runs and recovers afterward', async () => {
    const store = storeFor([job()]);

    let release!: () => void;

    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });

    const { client } = clientFor(async () => {
      await barrier;
      return accepted();
    });

    const dispatcher = createCaptureRelayDispatcher(store, client);

    const running = dispatcher.run(1);

    try {
      await expect(dispatcher.run(1)).rejects.toThrow('DISPATCH_BUSY');
    } finally {
      release();
      await running;
    }

    expect((await dispatcher.run(1)).claimed).toBe(0);
  });

  it.each([0, -1, 21, 1.5, Number.NaN])('rejects invalid dispatch limit', async (limit) => {
    const store = storeFor([job()]);
    const { client, fetch } = clientFor(async () => accepted());

    await expect(createCaptureRelayDispatcher(store, client).run(limit)).rejects.toThrow(
      'INVALID_DISPATCH_LIMIT',
    );

    expect(store.claim).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
});
