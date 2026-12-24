import { sha256 } from './auth';
import { json } from './response';
import type { Env, Tenant } from './types';

const maxBytes = 24 * 1024 * 1024;
const maxResultBytes = 512_000;
const formats = new Set([
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'audio/aac',
]);

type Segment = {
  ordinal: number;
  startMs: number;
  endMs: number;
  body: string;
};
type Transcript = {
  schemaVersion: 1;
  engine: 'faster-whisper';
  language: string;
  segments: Segment[];
};

export function validTranscript(value: unknown): value is Transcript {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<Transcript>;
  return (
    v.schemaVersion === 1 &&
    v.engine === 'faster-whisper' &&
    typeof v.language === 'string' &&
    /^[a-z]{2,8}$/.test(v.language) &&
    Array.isArray(v.segments) &&
    v.segments.length <= 4000 &&
    v.segments.every((s, index) => validSegment(s, index))
  );
}

function validSegment(value: unknown, index: number): boolean {
  if (!value || typeof value !== 'object') return false;
  const s = value as Segment;
  return (
    s.ordinal === index &&
    Number.isSafeInteger(s.startMs) &&
    Number.isSafeInteger(s.endMs) &&
    s.startMs >= 0 &&
    s.endMs > s.startMs &&
    s.endMs <= 1_800_000 &&
    typeof s.body === 'string' &&
    s.body.trim().length > 0 &&
    s.body.length <= 32000
  );
}

async function readTranscript(response: Response): Promise<Transcript> {
  const reader = response.body?.getReader();
  if (!reader) throw Error('Empty transcript');
  const decoder = new TextDecoder();
  let size = 0;
  let raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxResultBytes) throw Error('Transcript too large');
      raw += decoder.decode(value, { stream: true });
    }
    const result: unknown = JSON.parse(raw + decoder.decode());
    if (!validTranscript(result)) throw Error('Invalid transcript');
    return result;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function asrOrigin(env: Env): URL | undefined {
  const {
    MEDIA_ASR_URL,
    MEDIA_ASR_TOKEN,
    MEDIA_ASR_ACCESS_CLIENT_ID,
    MEDIA_ASR_ACCESS_CLIENT_SECRET,
  } = env;
  if (
    !MEDIA_ASR_URL ||
    !MEDIA_ASR_TOKEN ||
    MEDIA_ASR_TOKEN.length < 32 ||
    !MEDIA_ASR_ACCESS_CLIENT_ID ||
    !MEDIA_ASR_ACCESS_CLIENT_SECRET
  )
    return;
  const origin = new URL(MEDIA_ASR_URL);
  if (origin.protocol !== 'https:' || origin.username || origin.password) return;
  return origin;
}

async function recognize(env: Env, origin: URL, source: R2ObjectBody, type: string) {
  const response = await fetch(new URL('/v1/transcribe', origin), {
    method: 'POST',
    headers: {
      'Content-Type': type,
      'CF-Access-Client-Id': env.MEDIA_ASR_ACCESS_CLIENT_ID!,
      'CF-Access-Client-Secret': env.MEDIA_ASR_ACCESS_CLIENT_SECRET!,
      Authorization: 'Bearer ' + env.MEDIA_ASR_TOKEN,
    },
    body: await source.arrayBuffer(),
    redirect: 'error',
    signal: AbortSignal.timeout(105000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    return json(
      { error: 'Transcription origin failed' },
      response.status === 422 ? 422 : response.status === 429 ? 429 : 503,
    );
  }
  return readTranscript(response);
}

/** Resolve private audio through the tenant-scoped, immutable R2 source. */
export async function audioTranscript(env: Env, tenant: Tenant, key: string): Promise<Response> {
  const bucket = env.MEDIA_BUCKET;
  if (!bucket) return json({ error: 'Transcription unavailable' }, 503);
  try {
    const original = await bucket.head(key);
    if (!original) return json({ error: 'Source not found' }, 404);
    const type = original.httpMetadata?.contentType?.split(';')[0]?.trim().toLowerCase() ?? '';
    if (!formats.has(type) || original.size <= 0 || original.size > maxBytes)
      return json({ error: 'Unsupported audio' }, 415);
    const profile = env.MEDIA_ASR_PROFILE ?? 'pt-v1';
    if (!/^[a-z0-9-]{1,64}$/.test(profile)) return json({ error: 'Invalid ASR profile' }, 503);
    const digest = await sha256(JSON.stringify(['asr-v1', profile, tenant.id, key, original.etag]));
    const cacheKey = 'derived/' + tenant.id + '/asr-v1/' + digest + '.json';
    const cached = await bucket.get(cacheKey);
    if (cached) {
      const result = await readTranscript(new Response(cached.body)).catch(() => undefined);
      if (result) return json(result);
    }
    const origin = asrOrigin(env);
    if (!origin) return json({ error: 'ASR origin unavailable' }, 503);
    const source = await bucket.get(key);
    if (!source) return json({ error: 'Source not found' }, 404);
    if (source.etag !== original.etag || source.size !== original.size) {
      await source.body.cancel();
      return json({ error: 'Source changed' }, 409);
    }
    const result = await recognize(env, origin, source, type);
    if (result instanceof Response) return result;
    if ((await bucket.head(key))?.etag !== original.etag)
      return json({ error: 'Source changed' }, 409);
    await bucket.put(cacheKey, JSON.stringify(result), {
      httpMetadata: { contentType: 'application/json' },
    });
    return json(result);
  } catch {
    return json({ error: 'Transcription unavailable' }, 502);
  }
}
