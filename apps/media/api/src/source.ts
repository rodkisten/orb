import type { Env } from "./types";
import { json } from "./response";
export async function resolveSource(env: Env, key: string) {
  let origin: URL;
  try {
    origin = new URL(env.MEDIA_SOURCE_GATEWAY_URL);
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.search ||
      origin.hash ||
      origin.pathname !== "/"
    )
      throw Error("Invalid gateway");
  } catch {
    return json({ error: "Unavailable" }, 503);
  }
  let response: Response;
  let stage = "request";
  try {
    const request = new Request(new URL("/v1/source/sign", origin).toString(), {
      method: "POST",
      headers: {
        Authorization: "Bearer " + env.MEDIA_SOURCE_TOKEN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ key }),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    stage = env.MEDIA_SOURCE_GATEWAY ? "binding" : "http";
    response = await (env.MEDIA_SOURCE_GATEWAY
      ? env.MEDIA_SOURCE_GATEWAY.fetch(request)
      : fetch(request));
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const safeMessage = message
      .replace(/https?:\/\/[^\s]+/gi, "[url]")
      .replace(/Bearer\s+\S+/gi, "[credential]")
      .replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]")
      .slice(0, 240);
    console.warn("media.gateway.transport", {
      stage,
      kind: error instanceof Error ? error.name : "UnknownError",
      message: safeMessage,
    });
    return json({ error: "Source unavailable" }, 502);
  }
  if (!response.ok) {
    console.warn("media.gateway.rejected", { status: response.status });
    return json({ error: "Source unavailable" }, 502);
  }
  let result: unknown;
  try {
    result = await response.json();
  } catch {
    return json({ error: "Invalid source response" }, 502);
  }
  if (
    !result ||
    typeof result !== "object" ||
    typeof (result as Record<string, unknown>).url !== "string" ||
    typeof (result as Record<string, unknown>).expires !== "number"
  ) {
    return json({ error: "Invalid source response" }, 502);
  }
  let signed: URL;
  try {
    signed = new URL((result as { url: string }).url);
  } catch {
    return json({ error: "Invalid source response" }, 502);
  }
  const expectedPath =
    "/v1/source/" + key.split("/").map(encodeURIComponent).join("/");
  const sourceExpiry = Number(signed.searchParams.get("exp"));
  if (
    signed.origin !== origin.origin ||
    signed.username ||
    signed.password ||
    signed.hash ||
    signed.pathname !== expectedPath ||
    signed.searchParams.size !== 2 ||
    !signed.searchParams.has("sig") ||
    !/^[a-f0-9]{64}$/.test(signed.searchParams.get("sig") || "") ||
    !/^\d{10}$/.test(signed.searchParams.get("exp") || "") ||
    sourceExpiry !== (result as { expires: number }).expires
  ) {
    return json({ error: "Invalid source response" }, 502);
  }
  return { signed, result };
}
