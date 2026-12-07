import { resolveVariant } from "./variant-cache.ts";
import { mediaPresets } from "./presets.ts";
export interface Tenant {
  id: string;
  tokenHash: string;
  sourcePrefix: string;
}
export interface Env {
  MEDIA_BUCKET?: R2Bucket;
  MEDIA_GATEWAY?: Fetcher;
  MEDIA_COORDINATOR?: DurableObjectNamespace;
  MEDIA_ISSUER_TOKEN?: string;
  MEDIA_TENANTS_JSON: string;
  MEDIA_SOURCE_GATEWAY_URL: string;
  MEDIA_SOURCE_TOKEN: string;
  MEDIA_IMAGOR_URL?: string;
  MEDIA_IMAGOR_SECRET?: string;
  MEDIA_ACCESS_CLIENT_ID?: string;
  MEDIA_ACCESS_CLIENT_SECRET?: string;
}
const encoder = new TextEncoder();
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
async function sha256(value: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function parseTenants(raw: string): Tenant[] {
  const input: unknown = JSON.parse(raw);
  if (!Array.isArray(input) || input.length > 1000) throw Error('Invalid tenant configuration');
  const ids = new Set<string>();
  const hashes = new Set<string>();
  return input.map(value => {
    if (!value || typeof value !== 'object') throw Error('Invalid tenant');
    const tenant = value as Record<string, unknown>;
    const { id, tokenHash, sourcePrefix } = tenant;
    if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ||
        typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash) ||
        typeof sourcePrefix !== 'string' ||
        sourcePrefix !== `originals/tenants/${id}/` ||
        ids.has(id) || hashes.has(tokenHash)) throw Error('Invalid tenant configuration');
    ids.add(id);
    hashes.add(tokenHash);
    return { id, tokenHash, sourcePrefix };
  });
}
function validKey(key: unknown, prefix: string): key is string {
  return typeof key === 'string' && key.length <= 500 &&
    key.startsWith(prefix) && key.length > prefix.length &&
    !key.includes('%') && !key.includes('\\') &&
    key.split('/').every(part => part !== '' && part !== '.' && part !== '..');
}
function transformOptions(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some(key => !['width', 'height', 'quality', 'format', 'fit'].includes(key))) return null;
  const { width, height, quality = 80, format = 'webp', fit = 'contain' } = input;
  if (!Number.isInteger(width) || !Number.isInteger(height) ||
      (width as number) < 1 || (height as number) < 1 ||
      (width as number) > 4096 || (height as number) > 4096 ||
      (width as number) * (height as number) > 16000000 ||
      !Number.isInteger(quality) || (quality as number) < 30 || (quality as number) > 95 ||
      !['webp', 'avif', 'jpeg', 'png'].includes(format as string) ||
      !['contain', 'cover'].includes(fit as string)) return null;
  return (fit === 'contain' ? 'fit-in/' : '') + width + 'x' + height +
    '/filters:quality(' + quality + '):format(' + format + ')';
}
function base64Url(value: Uint8Array): string {
  let binary = '';
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function signImagor(path: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return base64Url(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(path)))) + "=";
}
function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}
const handler = {
  async fetch(request: Request, env: Env, coordinated = false): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/healthz') return json({ ok: true });
    const transform = url.pathname === '/v1/image/transform';
    if (!transform && url.pathname !== '/v1/source/sign') return json({ error: 'Not found' }, 404);
    if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const auth = request.headers.get('Authorization') || '';
    if (!auth.startsWith('Bearer ') || auth.length > 512) return json({ error: 'Unauthorized' }, 401);
    let tenants: Tenant[];
    try { tenants = parseTenants(env.MEDIA_TENANTS_JSON); }
    catch { return json({ error: 'Unavailable' }, 503); }
    const hash = await sha256(auth.slice(7));
    const tenant = tenants.find(entry => safeEqual(entry.tokenHash, hash));
    if (!tenant) return json({ error: 'Unauthorized' }, 401);
    const contentLength = Number(request.headers.get('Content-Length') || 0);
    if (contentLength > 1024) return json({ error: 'Payload too large' }, 413);
    const raw = await request.text();
    if (raw.length > 1024) return json({ error: 'Payload too large' }, 413);
    let payload: unknown;
    try { payload = JSON.parse(raw); }
    catch { return json({ error: 'Invalid JSON' }, 400); }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return json({ error: 'Invalid request' }, 400);
    }
    const input = payload as Record<string, unknown>;
    const key = input.key;
    const preset = typeof input.preset === "string" &&
      Object.hasOwn(mediaPresets, input.preset)
      ? mediaPresets[input.preset as keyof typeof mediaPresets]
      : undefined;
    if (transform && input.preset !== undefined &&
        (!preset || input.transform !== undefined)) {
      return json({ error: "Invalid preset" }, 400);
    }
    const baseOptions = transform ? transformOptions(preset ?? input.transform) : null;
    const options = baseOptions && input.preset === "blur"
      ? baseOptions + ":blur(8)"
      : baseOptions;
    if (transform && !options) return json({ error: 'Invalid transform' }, 400);
    if (!validKey(key, tenant.sourcePrefix)) return json({ error: 'Forbidden' }, 403);
    if (!env.MEDIA_SOURCE_TOKEN || env.MEDIA_SOURCE_TOKEN.length < 32) {
      return json({ error: 'Unavailable' }, 503);
    }
    let origin: URL;
    try {
      origin = new URL(env.MEDIA_SOURCE_GATEWAY_URL);
      if (origin.protocol !== 'https:' || origin.username || origin.password ||
          origin.search || origin.hash || origin.pathname !== '/') throw Error('Invalid gateway');
    } catch { return json({ error: 'Unavailable' }, 503); }
    if (!coordinated && transform && env.MEDIA_COORDINATOR && env.MEDIA_BUCKET) {
      const original = await env.MEDIA_BUCKET.head(key);
      if (!original) return json({ error: "Source not found" }, 404);
      const identity = JSON.stringify([tenant.id, key, options]);
      const id = env.MEDIA_COORDINATOR.idFromName(identity);
      return env.MEDIA_COORDINATOR.get(id).fetch(new Request(request.url, {
        method: "POST",
        headers: { Authorization: auth, "Content-Type": "application/json" },
        body: raw,
      }));
    }
    const prepareRender = async (): Promise<Response | { renderUrl: URL; expires: number }> => {
      let response: Response;
      let phase = 'request-construction';
      try {
        const sourceRequest = new Request(new URL('/v1/source/sign', origin), {
          method: 'POST',
          headers: {
            'Authorization': 'Bearer ' + env.MEDIA_SOURCE_TOKEN,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ key }),
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        });
        phase = 'gateway-fetch';
        response = env.MEDIA_GATEWAY ? await env.MEDIA_GATEWAY.fetch(sourceRequest) : await fetch(sourceRequest);
      } catch (error) {
        console.error('media_gateway_transport_failed', {
          transport: env.MEDIA_GATEWAY ? 'binding' : 'https',
          kind: error instanceof Error ? error.name : 'unknown',
          phase,
          timeoutSupported: typeof AbortSignal.timeout === 'function',
          category: error instanceof Error && /AbortSignal\.timeout/.test(error.message)
            ? 'timeout-api'
            : error instanceof Error && /redirect/i.test(error.message)
              ? 'redirect'
              : error instanceof Error && /signal/i.test(error.message)
                ? 'signal'
                : 'other',
        });
        return json({
          error: "Source unavailable",
          diagnostic: {
            phase,
            transport: env.MEDIA_GATEWAY ? "binding" : "https",
            timeoutSupported: typeof AbortSignal.timeout === "function",
            kind: error instanceof TypeError ? "TypeError" : "Other",
            category: error instanceof Error && /AbortSignal\.timeout/.test(error.message)
              ? "timeout-api"
              : error instanceof Error && /redirect/i.test(error.message)
                ? "redirect"
                : error instanceof Error && /signal/i.test(error.message)
                  ? "signal"
                  : "other",
          },
        }, 502);
      }
      if (!response.ok) {
        await response.body?.cancel();
        return json({ error: "Source unavailable", gatewayStatus: response.status }, 502);
      }
      let result: unknown;
      try { result = await response.json(); }
      catch { return json({ error: 'Invalid source response' }, 502); }
      if (!result || typeof result !== 'object' ||
          typeof (result as Record<string, unknown>).url !== 'string' ||
          typeof (result as Record<string, unknown>).expires !== 'number') {
        return json({ error: 'Invalid source response' }, 502);
      }
      let signed: URL;
      try { signed = new URL((result as { url: string }).url); }
      catch { return json({ error: 'Invalid source response' }, 502); }
      const expectedPath = '/v1/source/' + key.split('/').map(encodeURIComponent).join('/');
      const sourceExpiry = Number(signed.searchParams.get('exp'));
      if (signed.origin !== origin.origin || signed.username || signed.password ||
          signed.hash || signed.pathname !== expectedPath ||
          signed.searchParams.size !== 2 || !signed.searchParams.has('sig') ||
          !/^[a-f0-9]{64}$/.test(signed.searchParams.get('sig') || '') ||
          !/^\d{10}$/.test(signed.searchParams.get('exp') || '') ||
          sourceExpiry !== (result as { expires: number }).expires) {
        return json({ error: 'Invalid source response' }, 502);
      }
      if (!transform) return json(result);
      if (!env.MEDIA_IMAGOR_SECRET || env.MEDIA_IMAGOR_SECRET.length < 32) {
        return json({ error: 'Imagor unavailable' }, 503);
      }
      let imagor: URL;
      try {
        imagor = new URL(env.MEDIA_IMAGOR_URL || '');
        if (imagor.protocol !== 'https:' || imagor.username || imagor.password ||
            imagor.search || imagor.hash || imagor.pathname !== '/') throw Error('Invalid Imagor');
      } catch { return json({ error: 'Imagor unavailable' }, 503); }
      const imageSource = 'b64:' + base64Url(encoder.encode(signed.toString()));
      const expires = (result as { expires: number }).expires;
      const now = Math.floor(Date.now() / 1000);
      if (!Number.isSafeInteger(expires) || expires < now || expires > now + 60) {
        return json({ error: 'Invalid source expiration' }, 502);
      }
      // Imagor expire() uses milliseconds; never exceed the source URL's lifetime.
      const path = options + ':expire(' + expires * 1000 + ')/' + imageSource;
      const signature = await signImagor(path, env.MEDIA_IMAGOR_SECRET);
      const renderUrl = new URL('/' + signature + '/' + path, imagor);
      return { renderUrl, expires };
    };
    if (!transform || !env.MEDIA_BUCKET) {
      const prepared = await prepareRender();
      return prepared instanceof Response ? prepared : json({ url: prepared.renderUrl.toString(), expires: prepared.expires });
    }
    if (!env.MEDIA_ISSUER_TOKEN || env.MEDIA_ISSUER_TOKEN.length < 32) {
      return json({ error: "Delivery unavailable" }, 503);
    }
    const format = /:format\((webp|avif|jpeg|png)\)/.exec(options!)?.[1] as
      "webp" | "avif" | "jpeg" | "png";
    let stage = "cache";
    try {
      const variant = await resolveVariant(env.MEDIA_BUCKET, tenant.id, key, options!, format,
        async () => {
          stage = "source-sign";
          const prepared = await prepareRender();
          if (prepared instanceof Response) {
            const detail = await prepared.json() as { error?: string; gatewayStatus?: number };
            console.error("media_source_failed", { reason: detail.error, gatewayStatus: detail.gatewayStatus });
            throw new Error("Source detail: " + JSON.stringify({ reason: detail.error, gatewayStatus: detail.gatewayStatus }));
          }
          if (!env.MEDIA_ACCESS_CLIENT_ID || !env.MEDIA_ACCESS_CLIENT_SECRET) {
            throw new Error("Imagor Access credentials unavailable");
          }
          stage = "imagor";
          const rendered = await fetch(prepared.renderUrl, {
            headers: {
              "CF-Access-Client-Id": env.MEDIA_ACCESS_CLIENT_ID,
              "CF-Access-Client-Secret": env.MEDIA_ACCESS_CLIENT_SECRET,
            },
            redirect: "manual",
            signal: AbortSignal.timeout(30000),
          });
          if (!rendered.ok) {
            await rendered.body?.cancel();
            throw new Error("Imagor HTTP " + rendered.status);
          }
          stage = "variant-storage";
          return rendered;
        });
      stage = "delivery-sign";
      const deliveryRequest = new Request(new URL("/v1/sign", origin), {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.MEDIA_ISSUER_TOKEN,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ key: variant.key, ttl: 300 }),
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      const delivery = env.MEDIA_GATEWAY ? await env.MEDIA_GATEWAY.fetch(deliveryRequest) : await fetch(deliveryRequest);
      if (!delivery.ok) return json({ error: "Delivery unavailable" }, 502);
      const result = await delivery.json() as { url: string; expires: number };
      const target = new URL(result.url);
      if (target.origin !== origin.origin ||
          target.pathname !== "/v1/media/" + variant.key ||
          target.username || target.password || target.hash ||
          target.searchParams.size !== 2 ||
          !/^[a-f0-9]{64}$/.test(target.searchParams.get("sig") || "") ||
          target.searchParams.get("exp") !== String(result.expires) ||
          !Number.isSafeInteger(result.expires) ||
          result.expires < Math.floor(Date.now() / 1000) ||
          result.expires > Math.floor(Date.now() / 1000) + 300) {
        return json({ error: "Invalid delivery response" }, 502);
      }
      return json({ url: target.toString(), expires: result.expires, cached: variant.cached });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      const upstreamStatus = /^(?:Imagor|Source signing) HTTP (\d{3})$/.exec(message)?.[1];
      console.error("media_variant_failed", { stage, upstreamStatus });
      const sourceDetail = message.startsWith("Source detail: ") ? JSON.parse(message.slice(15)) : undefined;
      return json({ error: "Variant unavailable", stage, upstreamStatus, sourceDetail }, 502);
    }
  },
};

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return handler.fetch(request, env, false);
  },
};

// Each object serializes requests for one variant. Recheck R2 inside the
// handler after acquiring the queue; failed requests must release the queue.
export class MediaCoordinator {
  private tail: Promise<void> = Promise.resolve();
  private pending = 0;
  private env: Env;
  constructor(_state: DurableObjectState, env: Env) {
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    if (this.pending >= 16) {
      return Response.json({ error: "Variant queue full" }, {
        status: 429,
        headers: { "Retry-After": "5", "Cache-Control": "no-store" },
      });
    }
    this.pending++;
    const previous = this.tail;
    let release!: () => void;
    const slot = new Promise<void>(resolve => { release = resolve; });
    this.tail = previous.then(() => slot);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ready = await Promise.race([
        previous.then(() => true),
        new Promise<boolean>(resolve => {
          timer = setTimeout(() => resolve(false), 40000);
        }),
      ]);
      if (!ready) return Response.json({ error: "Variant queue timeout" }, {
        status: 503,
        headers: { "Retry-After": "5", "Cache-Control": "no-store" },
      });
      return await handler.fetch(request, this.env, true);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      this.pending--;
      release();
    }
  }
}
