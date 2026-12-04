const account = "549830258550a5d0ada2e37040751904";
const endpoint = "https://api.cloudflare.com/client/v4/accounts/" + account + "/access/service_tokens";
const name = "manage-to-terminal-gateway";
export function terminalCloudflare({ apiToken, fetcher = fetch }) {
  if (typeof apiToken !== "string" || !apiToken) throw new Error("Missing Cloudflare identity");
  const created = new Set();
  async function request(url, method, body, status) {
    try {
      const response = await fetcher(url, {
        method, redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { Authorization: "Bearer " + apiToken, "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status !== status) {
        await response.body?.cancel();
        throw new Error("Unexpected status");
      }
      const data = await response.json();
      if (data?.success !== true) throw new Error("Request rejected");
      return data;
    } catch { throw new Error("Cloudflare request failed"); }
  }
  return {
    async createTerminalToken() {
      const list = await request(endpoint + "?" + new URLSearchParams({ name, per_page: "1000" }), "GET", undefined, 200);
      if (!Array.isArray(list.result) || (list.result_info?.total_pages ?? 1) > 1)
        throw new Error("Token inventory incomplete");
      if (list.result.some(token => token.name === name)) throw new Error("Existing token requires reconciliation");
      // Never retry creation: a lost response may still have created a token.
      const { result } = await request(endpoint, "POST", { name, duration: "8760h" }, 201);
      if (typeof result?.id !== "string" || !/^[a-f0-9-]{36}$/i.test(result.id))
        throw new Error("Invalid token identifier");
      created.add(result.id);
      return { id: result.id, clientId: result.client_id, clientSecret: result.client_secret };
    },
    async revokeTerminalToken(id) {
      if (!created.has(id)) throw new Error("Cannot revoke an unrelated token");
      await request(endpoint + "/" + id, "DELETE", undefined, 200);
      created.delete(id);
    },
  };
}
