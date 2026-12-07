/** Versioned, tenant-scoped cache identity. Source ETag invalidates replaced originals. */
export async function variantKey(
  tenant: string,
  source: string,
  etag: string,
  options: string,
  format: "webp" | "avif" | "jpeg" | "png",
): Promise<string> {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(tenant) ||
      !source.startsWith("originals/tenants/" + tenant + "/") ||
      !etag || !options ||
      !["webp", "avif", "jpeg", "png"].includes(format)) {
    throw new Error("Invalid variant identity");
  }
  const identity = JSON.stringify(["v1", tenant, source, etag, options, format]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  const hash = Array.from(new Uint8Array(digest), byte =>
    byte.toString(16).padStart(2, "0")).join("");
  return "derived/" + tenant + "/v1/" + hash + "." + format;
}
