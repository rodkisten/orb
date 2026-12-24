import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

let createCoordinator: typeof import('../runtime/session-mosaico-capture-coordinator.mjs').createCaptureCoordinator;

const accountId = '900000000000000001';
const sessionId = '10000000-0000-4000-8000-000000000001';
const leaseToken = '10000000-0000-4000-8000-000000000002';

const sources = ['likes', 'bookmarks', 'list:12345'];

const filters = {
  retweets: false,
  replies: false,
  quotes: true,
  media: 'video',
  minLikes: 10,
  minRetweets: 2,
};

beforeAll(async () => {
  const runtime = process.env.PRISMA_RUNTIME;

  if (!runtime) {
    throw new Error('PRISMA_RUNTIME_REQUIRED');
  }

  const moduleUrl = pathToFileURL(resolve(runtime, 'session-mosaico-capture-coordinator.mjs')).href;

  const module = await import(moduleUrl);

  createCoordinator = module.createCaptureCoordinator;
});

function fixture(sourceId: string) {
  const job = { accountId, sessionId, sourceId };

  const capture = {
    supportsAuthorIdentity: true,
    claim: vi.fn(async () => ({
      code: 'OK',
      leaseToken,
      lease_until: Date.now() + 120_000,
      cursor: 'previous-cursor',
      filters_json: JSON.stringify({
        destinationId: '-100123',
        filters,
      }),
    })),
    page: vi.fn(async () => ({
      code: 'OK',
      recorded: 3,
      newDeliveries: 3,
    })),
    release: vi.fn(async () => ({
      code: 'OK',
      released: true,
    })),
  };

  const router = {
    run: vi.fn(async () => ({
      strategy: 'dom',
      eligible: true,
      complete: false,
      matched: [
        { id: '101', authorId: '201' },
        { id: '101', authorId: '201' },
        { id: '102', authorId: '202' },
        { id: '102', authorId: '999' },
        { id: '103' },
      ],
      scanned: 5,
    })),
  };

  const verifyIdentity = vi.fn(async () => ({
    verified: true,
    accountId,
  }));

  const coordinator = createCoordinator({
    capture,
    router,
    verifyIdentity,
  });

  return {
    job,
    capture,
    router,
    verifyIdentity,
    coordinator,
  };
}

describe.each(sources)('Automatic capture source: %s', (sourceId) => {
  it('preserves filters and verified author identities', async () => {
    const f = fixture(sourceId);

    const result = await f.coordinator.run(f.job);

    expect(result).toMatchObject({
      code: 'OK',
      strategy: 'dom',
      recorded: 3,
      newDeliveries: 3,
      checkpointAdvanced: false,
    });

    expect(f.router.run).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        accountId,
        sourceId,
        filters,
        cursor: 'previous-cursor',
      }),
    );

    expect(f.capture.page).toHaveBeenCalledExactlyOnceWith({
      accountId,
      sourceId,
      leaseToken,
      cursor: 'previous-cursor',
      tweets: [{ tweetId: '101', authorId: '201' }, { tweetId: '102' }, { tweetId: '103' }],
    });

    expect(f.verifyIdentity).toHaveBeenCalledTimes(2);
    expect(f.capture.release).not.toHaveBeenCalled();
  });

  it('supports legacy capture payloads', async () => {
    const f = fixture(sourceId);
    f.capture.supportsAuthorIdentity = false;

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'OK',
    });

    expect(f.capture.page).toHaveBeenCalledExactlyOnceWith({
      accountId,
      sourceId,
      leaseToken,
      cursor: 'previous-cursor',
      tweetIds: ['101', '102', '103'],
    });
  });

  it('rejects settings without a destination', async () => {
    const f = fixture(sourceId);

    f.capture.claim.mockResolvedValueOnce({
      code: 'OK',
      leaseToken,
      lease_until: Date.now() + 120_000,
      cursor: 'previous-cursor',
      filters_json: JSON.stringify(filters),
    });

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'INVALID_SETTINGS',
    });

    expect(f.router.run).not.toHaveBeenCalled();
    expect(f.capture.page).not.toHaveBeenCalled();

    expect(f.capture.release).toHaveBeenCalledExactlyOnceWith({
      accountId,
      sourceId,
      leaseToken,
      reason: 'INVALID_SETTINGS',
    });
  });

  it('does not capture an unverified account', async () => {
    const f = fixture(sourceId);

    f.verifyIdentity.mockResolvedValue({
      verified: true,
      accountId: '999',
    });

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'ACCOUNT_UNCONFIRMED',
    });

    expect(f.capture.claim).not.toHaveBeenCalled();
    expect(f.router.run).not.toHaveBeenCalled();
    expect(f.capture.page).not.toHaveBeenCalled();
  });

  it('rechecks account identity before persistence', async () => {
    const f = fixture(sourceId);

    f.verifyIdentity
      .mockResolvedValueOnce({
        verified: true,
        accountId,
      })
      .mockResolvedValueOnce({
        verified: true,
        accountId: '999',
      });

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'ACCOUNT_UNCONFIRMED',
    });

    expect(f.capture.page).not.toHaveBeenCalled();

    expect(f.capture.release).toHaveBeenCalledExactlyOnceWith({
      accountId,
      sourceId,
      leaseToken,
      reason: 'ACCOUNT_UNCONFIRMED',
    });
  });

  it('does not navigate when capture is not due', async () => {
    const f = fixture(sourceId);

    f.capture.claim.mockResolvedValue({
      code: 'NOT_DUE',
      leaseToken,
      lease_until: 0,
      cursor: null,
      filters_json: '',
    });

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'NOT_DUE',
    });

    expect(f.router.run).not.toHaveBeenCalled();
    expect(f.capture.page).not.toHaveBeenCalled();
  });

  it('releases rate-limited capture with cooldown', async () => {
    const f = fixture(sourceId);
    const until = Date.now() + 300_000;

    f.router.run.mockResolvedValueOnce({
      strategy: 'dom',
      eligible: false,
      complete: false,
      matched: [],
      scanned: 0,
      reason: 'RATE_LIMITED',
      until,
    } as Awaited<ReturnType<typeof f.router.run>>);

    expect(await f.coordinator.run(f.job)).toMatchObject({
      code: 'RATE_LIMITED',
    });

    expect(f.capture.page).not.toHaveBeenCalled();

    expect(f.capture.release).toHaveBeenCalledExactlyOnceWith({
      accountId,
      sourceId,
      leaseToken,
      reason: 'RATE_LIMITED',
      until,
    });
  });

  it('does not retry ambiguous persistence immediately', async () => {
    const f = fixture(sourceId);

    f.capture.page.mockRejectedValueOnce(new Error('fixture response lost'));

    expect(await f.coordinator.run(f.job)).toEqual({
      code: 'PERSISTENCE_UNCERTAIN',
    });

    expect(f.capture.page).toHaveBeenCalledTimes(1);
    expect(f.capture.release).not.toHaveBeenCalled();
  });

  it('honors cancellation before acquiring a lease', async () => {
    const f = fixture(sourceId);
    const controller = new AbortController();

    controller.abort();

    expect(
      await f.coordinator.run(f.job, {
        signal: controller.signal,
      }),
    ).toMatchObject({
      code: 'ABORTED',
    });

    expect(f.capture.claim).not.toHaveBeenCalled();
    expect(f.router.run).not.toHaveBeenCalled();
  });
});
