import type { Env } from "./types";
import { json } from "./response";

const maxBytes = 12 * 1024 * 1024;
const maxResultBytes = 512000;
const formats = new Set(["image/png", "image/jpeg", "image/webp"]);

function stage(
  correlationId: string,
  name: string,
  started: number,
  status?: number,
  code?: string,
) {
  console.info("ocr.stage", {
    worker: "orb-media-api",
    correlationId,
    stage: name,
    durationMs: Date.now() - started,
    status,
    code,
  });
}

function failure(code: string, status: number) {
  return json({ error: "Recognition unavailable", code }, status);
}

/** Forward only tenant-authorized immutable R2 images. */
export async function recognizeSource(
  env: Env,
  key: string,
  correlationId = crypto.randomUUID() as string,
): Promise<Response> {
  const started = Date.now();
  if (
    !env.MEDIA_BUCKET ||
    !env.MEDIA_OCR_URL ||
    !env.MEDIA_OCR_TOKEN ||
    env.MEDIA_OCR_TOKEN.length < 32 ||
    !env.MEDIA_OCR_ACCESS_CLIENT_ID ||
    !env.MEDIA_OCR_ACCESS_CLIENT_SECRET
  ) {
    stage(
      correlationId,
      "configuration",
      started,
      503,
      "ocr_origin_unconfigured",
    );
    return failure("ocr_origin_unconfigured", 503);
  }
  let origin: URL;
  try {
    origin = new URL(env.MEDIA_OCR_URL);
    if (origin.protocol !== "https:" || origin.username || origin.password)
      throw Error();
  } catch {
    return failure("ocr_origin_invalid_url", 503);
  }
  let source: R2ObjectBody | null;
  try {
    source = await env.MEDIA_BUCKET.get(key);
  } catch {
    stage(correlationId, "r2_read", started, 503, "ocr_r2_read_failed");
    return failure("ocr_r2_read_failed", 503);
  }
  stage(correlationId, "r2_read", started, source ? 200 : 404);
  if (!source) return failure("ocr_source_missing", 404);
  const type = source.httpMetadata?.contentType ?? "";
  try {
    if (!formats.has(type) || source.size <= 0 || source.size > maxBytes) {
      return failure("ocr_unsupported_source", 415);
    }
    const originStarted = Date.now();
    const response = await fetch(new URL("/v1/ocr", origin), {
      method: "POST",
      headers: {
        "CF-Access-Client-Id": env.MEDIA_OCR_ACCESS_CLIENT_ID,
        "CF-Access-Client-Secret": env.MEDIA_OCR_ACCESS_CLIENT_SECRET,
        Authorization: "Bearer " + env.MEDIA_OCR_TOKEN,
        "Content-Type": type,
        "X-OCR-Correlation-ID": correlationId,
      },
      body: await source.arrayBuffer(),
      redirect: "manual",
      signal: AbortSignal.timeout(105000),
    });
    const code = [301, 302, 303, 307, 308, 401, 403].includes(response.status)
      ? "ocr_origin_auth_failed"
      : "ocr_origin_http_failed";
    stage(
      correlationId,
      "origin",
      originStarted,
      response.status,
      response.ok ? undefined : code,
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return failure(code, 502);
    }
    const reader = response.body?.getReader();
    if (!reader) return failure("ocr_origin_invalid_result", 502);
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxResultBytes)
          return failure("ocr_origin_result_too_large", 502);
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return failure("ocr_origin_invalid_result", 502);
    }
    if (
      !payload ||
      typeof payload !== "object" ||
      !("schemaVersion" in payload) ||
      payload.schemaVersion !== 1 ||
      !("text" in payload) ||
      typeof payload.text !== "string" ||
      payload.text.length > 32000 ||
      !("engine" in payload) ||
      typeof payload.engine !== "string" ||
      !payload.engine ||
      payload.engine.length > 80
    )
      return failure("ocr_origin_invalid_result", 502);
    stage(correlationId, "validated", originStarted, 200);
    return json(payload, 200);
  } catch {
    stage(correlationId, "origin", started, 502, "ocr_origin_transport_failed");
    return failure("ocr_origin_transport_failed", 502);
  } finally {
    if (!source.body.locked) await source.body.cancel().catch(() => undefined);
  }
}
