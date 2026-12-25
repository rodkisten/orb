import { decodePalette } from './palette';
import { recognizeSource } from './ocr';
import { audioWaveform } from './waveform';
import { audioTranscript } from './transcript';
import { renderDerivative } from './derivatives';
import { mediaPresets } from './presets';
import type { Env, Tenant } from './types';
export type { Env, Tenant } from './types';
import { safeEqual, sha256, parseTenants, validKey } from './auth';
import { presetOptions } from './transform';
import { json } from './response';
import { resolveSource } from './source';
import { signedTransform } from './imagor';
import { resolveTweet } from './tweet';
const handler = {
  async fetch(request: Request, env: Env, coordinated = false): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/healthz') return json({ ok: true });
    const transform = url.pathname === '/v1/image/transform';
    const ocr = url.pathname === '/v1/image/ocr';
    const tweet = url.pathname === '/v1/social/tweet';
    const waveform = url.pathname === '/v1/audio/waveform';
    const transcript = url.pathname === '/v1/audio/transcribe';
    if (
      !transcript &&
      !waveform &&
      !tweet &&
      !ocr &&
      !transform &&
      url.pathname !== '/v1/source/sign'
    )
      return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ') || auth.length > 512)
      return json({ error: 'Unauthorized' }, 401);
    let tenants: Tenant[];
    try {
      tenants = parseTenants(env.MEDIA_TENANTS_JSON);
    } catch {
      return json({ error: 'Unavailable' }, 503);
    }
    const hash = await sha256(auth.slice(7));
    const tenant = tenants.find((entry) => safeEqual(entry.tokenHash, hash));
    if (!tenant) return json({ error: 'Unauthorized' }, 401);
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 1024) return json({ error: 'Payload too large' }, 413);
    const raw = await request.text();
    if (raw.length > 1024) return json({ error: 'Payload too large' }, 413);
    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      return json({ error: 'Invalid JSON' }, 400);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return json({ error: 'Invalid request' }, 400);
    }
    const input = payload as Record<string, unknown>;
    if (tweet) return resolveTweet(env, input.url, tenant.id);
    const key = input.key;
    const preset =
      typeof input.preset === 'string' && Object.hasOwn(mediaPresets, input.preset)
        ? mediaPresets[input.preset as keyof typeof mediaPresets]
        : undefined;
    if (transform && input.preset !== undefined && (!preset || input.transform !== undefined)) {
      return json({ error: 'Invalid preset' }, 400);
    }
    const options = transform ? presetOptions(preset ?? input.transform, input.preset, input.seed) : null;
    if (transform && !options) return json({ error: 'Invalid transform' }, 400);
    if (!validKey(key, tenant.sourcePrefix)) return json({ error: 'Forbidden' }, 403);
    if (waveform) return audioWaveform(env, tenant, key);
    if (transcript) return audioTranscript(env, tenant, key);
    if (ocr) {
      const candidate = request.headers.get('X-OCR-Correlation-ID') ?? '';
      const correlationId = /^[a-f0-9-]{36}$/i.test(candidate) ? candidate : crypto.randomUUID();
      console.info('ocr.stage', {
        worker: 'orb-media-api',
        correlationId,
        stage: 'tenant_authorized',
      });
      return recognizeSource(env, key, correlationId);
    }
    if (!env.MEDIA_SOURCE_TOKEN || env.MEDIA_SOURCE_TOKEN.length < 32) {
      return json({ error: 'Unavailable' }, 503);
    }
    if (transform && options && request.headers.get('Accept') === 'application/vnd.orb.image') {
      if (!coordinated && env.MEDIA_COORDINATOR && env.MEDIA_BUCKET) {
        const original = await env.MEDIA_BUCKET.head(key);
        if (!original) return json({ error: 'Source not found' }, 404);
        const identity = JSON.stringify([tenant.id, key, original.etag, options]);
        const id = env.MEDIA_COORDINATOR.idFromName(identity);
        return env.MEDIA_COORDINATOR.get(id).fetch(
          new Request(request.url, {
            method: 'POST',
            headers: {
              Authorization: auth,
              'Content-Type': 'application/json',
              Accept: 'application/vnd.orb.image',
            },
            body: raw,
          }),
        );
      }
      const rendered = await renderDerivative(env, tenant, key, options);
      if (input.preset !== 'palette' || !rendered.ok) return rendered;
      try {
        const palette = await decodePalette(await rendered.arrayBuffer());
        return json({ palette });
      } catch {
        return json({ error: 'Palette unavailable' }, 502);
      }
    }
    const source = await resolveSource(env, key);
    if (source instanceof Response) return source;
    const { signed, result } = source;
    if (!transform) return json(result);
    return signedTransform(env, options!, signed, (result as { expires: number }).expires);
  },
};

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handler.fetch(request, env);
  },
};

// Serialize rendering for each source variant with bounded admission.
export class MediaCoordinator {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;

  constructor(
    _state: DurableObjectState,
    private env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    if (this.pending >= 16) {
      return json({ error: 'Coordinator busy' }, 429);
    }

    this.pending++;
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise<void>((resolve) => {
      release = resolve;
    });

    try {
      await previous;
      return await handler.fetch(request, this.env, true);
    } finally {
      this.pending--;
      release();
    }
  }
}
