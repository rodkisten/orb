const account = "549830258550a5d0ada2e37040751904";
const endpoint =
  "https://api.cloudflare.com/client/v4/accounts/" +
  account +
  "/access/service_tokens";
const name = "manage-to-terminal-gateway";
export function terminalCloudflare({ apiToken, fetcher = fetch }) {
  if (typeof apiToken !== "string" || !apiToken)
    throw new Error("Missing Cloudflare identity");
  const created = new Set();
  async function request(url, method, body, status) {
    try {
      const response = await fetcher(url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: "Bearer " + apiToken,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (
        !(Array.isArray(status) ? status : [status]).includes(response.status)
      ) {
        await response.body?.cancel();
        throw new Error("Unexpected status");
      }
      const data = await response.json();
      if (data?.success !== true) throw new Error("Request rejected");
      return data;
    } catch {
      throw new Error("Cloudflare request failed");
    }
  }
  async function inventory() {
    const list = await request(
      endpoint + "?" + new URLSearchParams({ page: "1", per_page: "100" }),
      "GET",
      undefined,
      200,
    );
    if (
      !Array.isArray(list.result) ||
      !Number.isInteger(list.result_info?.total_pages) ||
      list.result_info.total_pages > 1 ||
      list.result_info.total_pages < 0 ||
      list.result_info.page !== 1 ||
      list.result_info.total_count !== list.result.length ||
      list.result.some((token) => !token || typeof token.name !== "string")
    )
      throw new Error("Token inventory incomplete");
    return list.result.filter((token) => token.name === name);
  }
  const preflight = async (clientId) => {
    const matches = await inventory();
    if (clientId === undefined && matches.length === 0) return;
    if (
      typeof clientId === "string" &&
      matches.length === 1 &&
      matches[0].client_id === clientId &&
      matches[0].enabled !== false &&
      Date.parse(matches[0].expires_at) > Date.now()
    )
      return;
    throw new Error("Token inventory requires reconciliation");
  };
  let creationAttempted = false;
  return {
    preflight,
    async createTerminalToken() {
      if (creationAttempted) throw new Error("Creation already attempted");
      creationAttempted = true;
      await preflight();
      // Never retry creation: a lost response may still have created a token.
      const { result } = await request(
        endpoint,
        "POST",
        { name, duration: "8760h" },
        [200, 201],
      );
      if (typeof result?.id !== "string" || !/^[a-f0-9-]{36}$/i.test(result.id))
        throw new Error("Invalid token identifier");
      created.add(result.id);
      return {
        id: result.id,
        clientId: result.client_id,
        clientSecret: result.client_secret,
      };
    },
    async revokeTerminalToken(id) {
      if (!created.has(id)) throw new Error("Cannot revoke an unrelated token");
      await request(endpoint + "/" + id, "DELETE", undefined, 200);
      created.delete(id);
    },
  };
}
