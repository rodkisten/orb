import type { Env } from './types';
import { json } from './response';

/** Forward only tenant-authorized immutable R2 images. */
export async function recognizeSource(env: Env, key: string): Promise<Response> {
  if (!env.MEDIA_BUCKET || !env.MEDIA_OCR_URL || !env.MEDIA_OCR_TOKEN || env.MEDIA_OCR_TOKEN.length < 32)
    return json({ error: 'OCR unavailable' }, 503);
  const accessId = env.MEDIA_OCR_ACCESS_CLIENT_ID;
  const accessSecret = env.MEDIA_OCR_ACCESS_CLIENT_SECRET;
  if (!accessId || !accessSecret) return json({ error: 'OCR unavailable' }, 503);
  const origin = new URL(env.MEDIA_OCR_URL);
  if (origin.protocol !== 'https:' || origin.username || origin.password)
    return json({ error: 'OCR unavailable' }, 503);
  const source = await env.MEDIA_BUCKET.get(key);
  if (!source) return json({ error: 'Source not found' }, 404);
  const type = source.httpMetadata?.contentType ?? '';
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type) || source.size > 12 * 1024 * 1024) {
    await source.body.cancel();
    return json({ error: 'Unsupported source' }, 415);
  }
  try {
    const accessHeaders = {
      'CF-Access-Client-Id': accessId,
      'CF-Access-Client-Secret': accessSecret,
    };
    const response = await fetch(new URL('/v1/ocr', origin), {
      method: 'POST',
      headers: { ...accessHeaders, Authorization: 'Bearer ' + env.MEDIA_OCR_TOKEN, 'Content-Type': type },
      body: await source.arrayBuffer(),
      redirect: 'error',
      signal: AbortSignal.timeout(105000),
    });
    if (!response.ok) return json({ error: 'Recognition unavailable' }, 502);
    return new Response(response.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch {
    return json({ error: 'Recognition unavailable' }, 502);
  }
}
