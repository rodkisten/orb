import type { Env } from "./types";
import { json } from "./response";
const encoder = new TextEncoder();
function base64Url(value: Uint8Array): string {
  let binary = "";
  for (const byte of value) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
async function signImagor(path: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return (
    base64Url(
      new Uint8Array(
        await crypto.subtle.sign("HMAC", key, encoder.encode(path)),
      ),
    ) + "="
  );
}
export async function signedTransform(
  env: Env,
  options: string,
  signed: URL,
  sourceExpires: number,
): Promise<Response> {
  if (!env.MEDIA_IMAGOR_SECRET || env.MEDIA_IMAGOR_SECRET.length < 32) {
    return json({ error: "Imagor unavailable" }, 503);
  }
  let imagor: URL;
  try {
    imagor = new URL(env.MEDIA_IMAGOR_URL || "");
    if (
      imagor.protocol !== "https:" ||
      imagor.username ||
      imagor.password ||
      imagor.search ||
      imagor.hash ||
      imagor.pathname !== "/"
    )
      throw Error("Invalid Imagor");
  } catch {
    return json({ error: "Imagor unavailable" }, 503);
  }
  const imageSource = "b64:" + base64Url(encoder.encode(signed.toString()));
  const expires = sourceExpires;
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(expires) || expires < now || expires > now + 60) {
    return json({ error: "Invalid source expiration" }, 502);
  }
  // Imagor expire() uses milliseconds; never exceed the source URL's lifetime.
  const path = options + ":expire(" + expires * 1000 + ")/" + imageSource;
  const signature = await signImagor(path, env.MEDIA_IMAGOR_SECRET);
  return json({
    url: new URL("/" + signature + "/" + path, imagor).toString(),
    expires,
  });
}
