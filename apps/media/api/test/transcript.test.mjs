import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { loadModule, loadWorker } from './load-worker.mjs';

globalThis.crypto ??= webcrypto;
const { validTranscript } = await loadModule(new URL('../src/transcript.ts', import.meta.url));
const api = await loadWorker(new URL('../src/index.ts', import.meta.url));
const key = 'originals/tenants/jardim/audio/fixture';
const token = 'fixture-tenant-token';
const payload = {
  schemaVersion: 1,
  engine: 'faster-whisper',
  language: 'pt',
  segments: [{ ordinal: 0, startMs: 0, endMs: 100, body: 'Olá' }],
};

function environment() {
  const cache = new Map();
  let etag = 'v1';
  const meta = () => ({ etag, size: 3, httpMetadata: { contentType: 'audio/webm' } });
  return {
    cache,
    changeSource: () => {
      etag = 'v2';
    },
    MEDIA_TENANTS_JSON: JSON.stringify([
      {
        id: 'jardim',
        tokenHash: createHash('sha256').update(token).digest('hex'),
        sourcePrefix: 'originals/tenants/jardim/',
      },
    ]),
    MEDIA_ASR_URL: 'https://asr.example',
    MEDIA_ASR_TOKEN: 's'.repeat(32),
    MEDIA_ASR_ACCESS_CLIENT_ID: 'fixture',
    MEDIA_ASR_ACCESS_CLIENT_SECRET: 'fixture',
    MEDIA_BUCKET: {
      head: async (requested) => (requested === key ? meta() : null),
      get: async (requested) =>
        requested === key
          ? {
              ...meta(),
              body: new Response('abc').body,
              arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
            }
          : cache.has(requested)
            ? { body: new Response(cache.get(requested)).body }
            : null,
      put: async (requested, value) => cache.set(requested, value),
    },
  };
}

function request(source = key, auth = token) {
  return new Request('https://media.example/v1/audio/transcribe', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + auth },
    body: JSON.stringify({ key: source }),
  });
}

test('rejects malformed transcript segments', () => {
  assert.equal(validTranscript(payload), true);
  assert.equal(validTranscript({ ...payload, segments: [] }), true);
  for (const fields of [{ ordinal: 1 }, { endMs: 0 }, { startMs: -1 }, { body: '' }]) {
    assert.equal(
      validTranscript({
        ...payload,
        segments: [{ ...payload.segments[0], ...fields }],
      }),
      false,
    );
  }
});

test('authorizes source, caches by revision, and rejects redirects', async () => {
  const env = environment();
  const fetchBefore = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (url, init) => {
      calls++;
      assert.equal(String(url), 'https://asr.example/v1/transcribe');
      assert.equal(init.redirect, 'error');
      return Response.json(payload);
    };
    assert.equal((await api.fetch(request('originals/tenants/other/file'), env)).status, 403);
    assert.equal((await api.fetch(request(key, 'wrong'), env)).status, 401);
    assert.equal(calls, 0);
    for (let i = 0; i < 2; i++) {
      const result = await api.fetch(request(), env);
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), payload);
    }
    assert.equal(calls, 1);
    env.changeSource();
    globalThis.fetch = async () => {
      throw Error('redirect rejected');
    };
    assert.equal((await api.fetch(request(), env)).status, 502);
    assert.equal(env.cache.size, 1);
  } finally {
    globalThis.fetch = fetchBefore;
  }
});
