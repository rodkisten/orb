import type { Env, Tenant } from "./types";
import { sha256 } from "./auth";
import { json } from "./response";

const maxBytes = 24 * 1024 * 1024;
const formats = new Set([
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/mpeg",
  "audio/wav",
  "audio/aac",
]);

export function validWaveform(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.schemaVersion === 1 &&
    v.sampleRate === 8000 &&
    typeof v.durationMs === "number" &&
    Number.isInteger(v.durationMs) &&
    v.durationMs > 0 &&
    v.durationMs <= 1800000 &&
    Array.isArray(v.peaks) &&
    v.peaks.length === 1024 &&
    v.peaks.every(
      (p: unknown) =>
        typeof p === "number" && Number.isInteger(p) && p >= 0 && p <= 255,
    )
  );
}

async function readResult(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw Error("Empty waveform");
  const decoder = new TextDecoder();
  let size = 0;
  let raw = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 16384) throw Error("Waveform too large");
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export async function audioWaveform(
  env: Env,
  tenant: Tenant,
  key: string,
): Promise<Response> {
  const bucket = env.MEDIA_BUCKET;
  if (!bucket) return json({ error: "Waveform unavailable" }, 503);
  try {
    const original = await bucket.head(key);
    if (!original) return json({ error: "Source not found" }, 404);
    const type =
      original.httpMetadata?.contentType?.split(";")[0]?.trim().toLowerCase() ??
      "";
    if (!formats.has(type) || original.size <= 0 || original.size > maxBytes)
      return json({ error: "Unsupported audio" }, 415);
    const digest = await sha256(
      JSON.stringify(["waveform-v1", tenant.id, key, original.etag]),
    );
    const cacheKey =
      "derived/" + tenant.id + "/waveform-v1/" + digest + ".json";
    const cached = await bucket.get(cacheKey);
    if (cached) {
      const value = await readResult(new Response(cached.body)).catch(
        () => null,
      );
      if (validWaveform(value)) return json(value);
    }
    if (
      !env.MEDIA_OCR_URL ||
      !env.MEDIA_OCR_TOKEN ||
      env.MEDIA_OCR_TOKEN.length < 32 ||
      !env.MEDIA_OCR_ACCESS_CLIENT_ID ||
      !env.MEDIA_OCR_ACCESS_CLIENT_SECRET
    )
      return json({ error: "Waveform origin unavailable" }, 503);
    const origin = new URL(env.MEDIA_OCR_URL);
    if (origin.protocol !== "https:" || origin.username || origin.password)
      return json({ error: "Waveform origin unavailable" }, 503);
    const source = await bucket.get(key);
    if (!source) return json({ error: "Source not found" }, 404);
    if (source.etag !== original.etag || source.size > maxBytes) {
      await source.body.cancel();
      return json({ error: "Source changed" }, 409);
    }
    const response = await fetch(new URL("/v1/waveform", origin), {
      method: "POST",
      headers: {
        "Content-Type": type,
        "CF-Access-Client-Id": env.MEDIA_OCR_ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret": env.MEDIA_OCR_ACCESS_CLIENT_SECRET,
        Authorization: "Bearer " + env.MEDIA_OCR_TOKEN,
      },
      body: await source.arrayBuffer(),
      redirect: "error",
      signal: AbortSignal.timeout(105000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return json({ error: "Waveform extraction failed" }, 502);
    }
    const value = await readResult(response);
    if (!validWaveform(value)) return json({ error: "Invalid waveform" }, 502);
    if ((await bucket.head(key))?.etag !== original.etag)
      return json({ error: "Source changed" }, 409);
    await bucket.put(cacheKey, JSON.stringify(value), {
      httpMetadata: { contentType: "application/json" },
    });
    console.info("audio.waveform.generated", { schemaVersion: 1 });
    return json(value);
  } catch {
    return json({ error: "Waveform unavailable" }, 502);
  }
}
