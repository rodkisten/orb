import type { Tenant } from "./types";
const encoder = new TextEncoder();
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++)
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return result === 0;
}
export async function sha256(value: string): Promise<string> {
  const bytes = new Uint8Array(
    await crypto.subtle.digest("SHA-256", encoder.encode(value)),
  );
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function parseTenants(raw: string): Tenant[] {
  const input: unknown = JSON.parse(raw);
  if (!Array.isArray(input) || input.length > 1000)
    throw Error("Invalid tenant configuration");
  const ids = new Set<string>();
  const hashes = new Set<string>();
  return input.map((value) => {
    if (!value || typeof value !== "object") throw Error("Invalid tenant");
    const tenant = value as Record<string, unknown>;
    const { id, tokenHash, sourcePrefix } = tenant;
    if (
      typeof id !== "string" ||
      !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(id) ||
      typeof tokenHash !== "string" ||
      !/^[a-f0-9]{64}$/.test(tokenHash) ||
      typeof sourcePrefix !== "string" ||
      sourcePrefix !== `originals/tenants/${id}/` ||
      ids.has(id) ||
      hashes.has(tokenHash)
    )
      throw Error("Invalid tenant configuration");
    ids.add(id);
    hashes.add(tokenHash);
    return { id, tokenHash, sourcePrefix };
  });
}
export function validKey(key: unknown, prefix: string): key is string {
  return (
    typeof key === "string" &&
    key.length <= 500 &&
    key.startsWith(prefix) &&
    key.length > prefix.length &&
    !key.includes("%") &&
    !key.includes("\\") &&
    key.split("/").every((part) => part !== "" && part !== "." && part !== "..")
  );
}
