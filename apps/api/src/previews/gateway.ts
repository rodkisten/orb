import { findPreview } from "./registry";
import { redeemPreviewPass, validatePreviewSession } from "./passes";

type Bindings = { ORB_DB: D1Database };

function statusPage(status: number, message: string): Response {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

export default {
  async fetch(request: Request, env: Bindings): Promise<Response> {
    const url = new URL(request.url);
    const passHost = url.hostname.startsWith("pass-");
    const hostname = passHost ? url.hostname.slice(5) : url.hostname;
    const match = /^sandbox-pr([1-9][0-9]{0,8})\.migos\.club$/.exec(hostname);
    if (!match) return statusPage(404, "Unknown preview hostname");
    if (request.method !== "GET" && request.method !== "HEAD")
      return statusPage(405, "Preview gateway is read-only");
    if (
      url.pathname === "/api" ||
      url.pathname.startsWith("/api/") ||
      url.pathname === "/ws" ||
      url.pathname.startsWith("/ws/")
    )
      return statusPage(403, "Preview API is not exposed by this gateway");
    const preview = await findPreview(env.ORB_DB, hostname);
    if (!preview || preview.status === "removed")
      return statusPage(404, "Preview not available");
    if (preview.status !== "ready")
      return statusPage(503, "Preview " + preview.status);
    const origin = "https://pr" + match[1] + ".sandbox.migos.club";
    if (preview.upstream !== origin)
      return statusPage(502, "Invalid preview target");
    if (passHost) {
      const token = url.searchParams.get("orb_pass");
      if (token !== null) {
        if (request.method !== "GET")
          return statusPage(405, "Invalid redemption method");
        const redeemed = await redeemPreviewPass(
          env.ORB_DB,
          token,
          hostname,
          preview.sha,
        );
        if (!redeemed)
          return statusPage(403, "Invalid or expired preview pass");
        url.searchParams.delete("orb_pass");
        const maxAge = Math.max(
          0,
          Math.floor((redeemed.expiresAt - Date.now()) / 1000),
        );
        return new Response(null, {
          status: 303,
          headers: {
            location: url.toString(),
            "set-cookie":
              "__Host-orb_preview=" +
              redeemed.session +
              "; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=" +
              maxAge,
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
          },
        });
      }
      const session = /(?:^|;\s*)__Host-orb_preview=([a-f0-9]{64})(?:;|$)/.exec(
        request.headers.get("cookie") ?? "",
      )?.[1];
      if (
        !session ||
        !(await validatePreviewSession(
          env.ORB_DB,
          session,
          hostname,
          preview.sha,
        ))
      )
        return statusPage(403, "Preview pass required");
    }
    const target = new URL(origin);
    target.pathname = url.pathname;
    target.search = url.search;
    const headers = new Headers();
    for (const name of [
      "accept",
      "accept-language",
      "range",
      "if-none-match",
      "if-modified-since",
    ]) {
      const value = request.headers.get(name);
      if (value) headers.set(name, value);
    }
    try {
      const response = await fetch(target, {
        method: request.method,
        headers,
        redirect: "manual",
      });
      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.status !== 304
      )
        return statusPage(502, "Upstream redirect blocked");
      const outgoing = new Headers(response.headers);
      outgoing.delete("set-cookie");
      outgoing.set("cache-control", "no-store");
      outgoing.set("referrer-policy", "no-referrer");
      return new Response(response.body, {
        status: response.status,
        headers: outgoing,
      });
    } catch {
      return statusPage(502, "Preview upstream unavailable");
    }
  },
};
