import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { registerSmartCapture } from './src/smart-capture-routes.ts';

const runtime = process.env.PRISMA_RUNTIME;
assert(runtime);

const { createMosaicoCaptureClient } = await import(`${runtime}/session-mosaico-capture-api.mjs`);

const db = new DatabaseSync(':memory:');

db.exec('PRAGMA foreign_keys = ON');

const migrations = readdirSync(new URL('./migrations/', import.meta.url))
  .filter((name) => name.endsWith('.sql'))
  .sort();

for (const migration of migrations) {
  try {
    db.exec(readFileSync(new URL(`./migrations/${migration}`, import.meta.url), 'utf8'));
  } catch (error) {
    throw new Error(`MIGRATION_FAILED: ${migration}`, {
      cause: error,
    });
  }
}

console.log('REAL MIGRATIONS:', migrations.length);

function prepare(sql: string, args: unknown[] = []) {
  const statement = db.prepare(sql);

  return {
    bind(...values: unknown[]) {
      return prepare(sql, values);
    },
    async first() {
      return statement.get(...args) ?? null;
    },
    async all() {
      return {
        success: true,
        results: statement.all(...args),
      };
    },
    async run() {
      const result = statement.run(...args);

      return {
        success: true,
        meta: { changes: Number(result.changes) },
      };
    },
  };
}

const binding = {
  prepare,
  async batch(statements: ReturnType<typeof prepare>[]) {
    db.exec('BEGIN');

    try {
      const results = [];

      for (const statement of statements) {
        results.push(await statement.run());
      }

      db.exec('COMMIT');
      return results;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  },
};

const app = new Hono();
const token = randomUUID() + randomUUID();

registerSmartCapture(app, async (c, next) => {
  if (c.req.header('Authorization') !== `Bearer ${token}`) {
    return c.json({ error: 'UNAUTHORIZED' }, 401);
  }

  await next();
});

const fetchImpl = async (url: string, options: RequestInit) => {
  const parsed = new URL(url);

  assert.equal(parsed.origin, 'https://dev.mosaico.migos.club');

  assert(parsed.pathname.startsWith('/v1/'));

  return app.request(parsed.pathname.slice(3), options, { DB: binding });
};

const accountId = '900000000000000001';
const sourceId = 'likes';
const destinationId = 'prisma-isolated-fixture';

const resource = `/captures/${accountId}/sources/${sourceId}`;

const client = createMosaicoCaptureClient({
  origin: 'https://dev.mosaico.migos.club',
  token,
  fetchImpl,
  supportsAuthorIdentity: true,
});

const legacy = createMosaicoCaptureClient({
  origin: 'https://dev.mosaico.migos.club',
  token,
  fetchImpl,
});

const config = await app.request(
  resource,
  {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      kind: 'likes',
      enabled: true,
      intervalSeconds: 60,
      destinationId,
      filters: {
        retweets: false,
        replies: false,
        quotes: true,
        media: 'all',
        minLikes: 0,
        minRetweets: 0,
      },
    }),
  },
  { DB: binding },
);

assert.equal(config.status, 200);

async function claim() {
  db.prepare(
    'UPDATE capture_sources SET next_run_at = 0 ' + 'WHERE account_id = ? AND source_id = ?',
  ).run(accountId, sourceId);

  const result = await client.claim({
    accountId,
    sourceId,
  });

  assert.equal(result.code, 'OK');
  return result.leaseToken;
}

function author(tweetId: string) {
  return db
    .prepare('SELECT author_id FROM captured_tweets ' + 'WHERE account_id = ? AND tweet_id = ?')
    .get(accountId, tweetId)?.author_id;
}

function count(table: string) {
  assert(['captured_tweets', 'captured_tweet_origins', 'capture_delivery_outbox'].includes(table));

  return db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total;
}

let leaseToken = await claim();

const first = await client.page({
  accountId,
  sourceId,
  leaseToken,
  cursor: 'page-1',
  tweets: [{ tweetId: '101', authorId: '201' }, { tweetId: '102' }],
});

assert.equal(first.code, 'OK');
assert.equal(first.recorded, 2);
assert.equal(first.newDeliveries, 2);
assert.equal(author('101'), '201');
assert.equal(author('102'), null);

console.log('PASS: enriched and optional author persistence');

leaseToken = await claim();

const second = await legacy.page({
  accountId,
  sourceId,
  leaseToken,
  cursor: 'page-2',
  tweetIds: ['101', '103'],
});

assert.equal(second.code, 'OK');
assert.equal(second.newDeliveries, 1);
assert.equal(author('101'), '201');
assert.equal(author('103'), null);

console.log('PASS: legacy compatibility and deduplication');

leaseToken = await claim();

const third = await client.page({
  accountId,
  sourceId,
  leaseToken,
  cursor: 'page-3',
  tweets: [
    { tweetId: '101', authorId: '999' },
    { tweetId: '102', authorId: '202' },
    { tweetId: '102', authorId: '202' },
  ],
});

assert.equal(third.code, 'OK');
assert.equal(third.recorded, 2);
assert.equal(third.newDeliveries, 0);
assert.equal(author('101'), '201');
assert.equal(author('102'), '202');

console.log('PASS: identity enrichment and conflict preservation');

const stale = await client.page({
  accountId,
  sourceId,
  leaseToken,
  cursor: 'invalid-cursor',
  tweets: [{ tweetId: '104', authorId: '204' }],
});

assert.equal(stale.code, 'LEASE_LOST');
assert.equal(author('104'), undefined);

console.log('PASS: stale lease rejected');

const source = db
  .prepare(
    'SELECT cursor, lease_token FROM capture_sources ' + 'WHERE account_id = ? AND source_id = ?',
  )
  .get(accountId, sourceId);

assert.equal(source?.cursor, 'page-3');
assert.equal(source?.lease_token, null);

assert.equal(count('captured_tweets'), 3);
assert.equal(count('captured_tweet_origins'), 3);
assert.equal(count('capture_delivery_outbox'), 3);

console.log('PASS: cursor and lease consistency');
console.log('PASS: exactly-once outbox insertion');

console.log('CAPTURED TWEETS:', count('captured_tweets'));
console.log('OUTBOX ENTRIES:', count('capture_delivery_outbox'));
console.log('EXTERNAL HTTP REQUESTS: 0');
console.log('E2E: 6/6 PASS');

db.close();
