import type { Env, Tenant } from "./types";
import { sha256 } from "./auth";
import { json } from "./response";
import { resolveSource } from "./source";
import { signedTransform } from "./imagor";

const maxBytes = 8 * 1024 * 1024;
async function boundedBytes(response: Response): Promise<ArrayBuffer> {
  const reader = response.body?.getReader();
  if (!reader) throw Error("Empty image");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error("Image too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (!size) throw Error("Empty image");
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}
function imageResponse(body: BodyInit, type: string, hit: boolean) {
  return new Response(body, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Orb-Media-Cache": hit ? "HIT" : "MISS",
    },
  });
}
export async function renderDerivative(
  env: Env,
  tenant: Tenant,
  key: string,
  options: string,
): Promise<Response> {
  const bucket = env.MEDIA_BUCKET;
  if (!bucket) return json({ error: "Cache unavailable" }, 503);
  try {
    const original = await bucket.head(key);
    if (!original) return json({ error: "Source not found" }, 404);
    const format = /:format\((webp|avif|jpeg|png)\)/.exec(options)?.[1];
    if (!format) return json({ error: "Invalid format" }, 400);
    const type = "image/" + format;
    const digest = await sha256(
      JSON.stringify(["v1", key, original.etag, options]),
    );
    const cacheKey = "derived/" + tenant.id + "/v1/" + digest + "." + format;
    const cached = await bucket.get(cacheKey);
    if (cached) return imageResponse(cached.body, type, true);
    const source = await resolveSource(env, key);
    if (source instanceof Response) {
      console.warn("media.source.failed", { status: source.status });
      return source;
    }
    const signed = await signedTransform(
      env,
      options,
      source.signed,
      (source.result as { expires: number }).expires,
    );
    if (!signed.ok) {
      console.warn("media.sign.failed", { status: signed.status });
      return signed;
    }
    const { url } = (await signed.json()) as { url: string };
    const headers = new Headers();
    if (env.MEDIA_ACCESS_CLIENT_ID && env.MEDIA_ACCESS_CLIENT_SECRET) {
      if (new URL(url).origin !== new URL(env.MEDIA_IMAGOR_URL || "").origin) {
        return json({ error: "Invalid Imagor origin" }, 502);
      }
      headers.set("CF-Access-Client-Id", env.MEDIA_ACCESS_CLIENT_ID);
      headers.set("CF-Access-Client-Secret", env.MEDIA_ACCESS_CLIENT_SECRET);
    }
    const image = await fetch(url, {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (
      !image.ok ||
      image.headers.get("Content-Type")?.split(";")[0] !== type
    ) {
      console.warn("media.imagor.failed", {
        status: image.status,
        contentType: image.headers.get("Content-Type"),
      });
      await image.body?.cancel();
      return json(
        { error: "Invalid image response", upstreamStatus: image.status },
        502,
      );
    }
    const bytes = await boundedBytes(image);
    const current = await bucket.head(key);
    if (current?.etag !== original.etag)
      return json({ error: "Source changed" }, 409);
    await bucket.put(cacheKey, bytes, {
      onlyIf: { etagDoesNotMatch: "*" },
      httpMetadata: { contentType: type },
    });
    console.info("media.derivative.rendered", {
      bytes: bytes.byteLength,
      type,
    });
    return imageResponse(bytes, type, false);
  } catch (error) {
    console.warn("media.derivative.failed", {
      kind: error instanceof Error ? error.name : "UnknownError",
    });
    return json({ error: "Derivative unavailable" }, 502);
  }
}
