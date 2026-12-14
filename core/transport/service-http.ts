export interface ServiceCredentials {
  url?: string;
  token?: string;
  accessId?: string;
  accessSecret?: string;
}

export async function requestService(
  config: ServiceCredentials,
  path: string,
  body: unknown,
  timeoutMs: number,
  options: { protocol?: 1 } = {},
): Promise<Response | undefined> {
  const base = new URL(config.url ?? "");
  if (
    base.protocol !== "https:" ||
    base.username ||
    base.password ||
    !config.token
  )
    return undefined;
  const target = new URL(path, base);
  if (target.origin !== base.origin || target.username || target.password)
    throw new Error("Invalid service endpoint");
  const headers = new Headers({
    Authorization: "Bearer " + config.token,
    "Content-Type": "application/json",
  });
  if (options.protocol === 1) {
    headers.set("X-Orb-Protocol", "1");
  }
  if (config.accessId && config.accessSecret) {
    headers.set("CF-Access-Client-Id", config.accessId);
    headers.set("CF-Access-Client-Secret", config.accessSecret);
  }
  return fetch(target.toString(), {
    method: body === undefined ? "GET" : "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
}
