import { variantKey } from "./variant-key.ts";

type Format = "webp" | "avif" | "jpeg" | "png";
const maxBytes = 16 * 1024 * 1024;

export async function resolveVariant(
  bucket: R2Bucket,
  tenant: string,
  source: string,
  options: string,
  format: Format,
  render: () => Promise<Response>,
): Promise<{ key: string; cached: boolean }> {
  const original = await bucket.head(source);
  if (!original) throw new Error("Source not found");
  const key = await variantKey(tenant, source, original.etag, options, format);
  if (await bucket.head(key)) return { key, cached: true };

  const response = await render();
  const type = "image/" + format;
  if (!response.ok || response.headers.get("Content-Type")?.split(";")[0] !== type || !response.body) {
    await response.body?.cancel();
    throw new Error("Invalid render response");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new Error("Variant too large");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  if (!size) throw new Error("Empty variant");
  const current = await bucket.head(source);
  if (current?.etag !== original.etag) throw new Error("Source changed");
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const stored = await bucket.put(key, bytes, {
    onlyIf: { etagDoesNotMatch: "*" },
    httpMetadata: { contentType: type },
  });
  return { key, cached: stored === null };
}
