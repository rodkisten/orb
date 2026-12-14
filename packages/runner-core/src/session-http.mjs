const prefix = "/v1/execution/session";

export async function handleSessionRequest({ req, url, queue, reply }) {
  if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
    return false;
  }

  if (
    typeof queue.openSession !== "function" ||
    typeof queue.executeSession !== "function" ||
    typeof queue.getSession !== "function" ||
    typeof queue.closeSession !== "function"
  ) {
    req.resume();

    reply(503, {
      error: "Session execution unavailable",
    });

    return true;
  }

  if (req.method === "GET" && url.pathname === prefix) {
    req.resume();

    reply(
      200,
      queue.getSession(
        url.searchParams.get("repository"),
        url.searchParams.get("sessionId"),
      ),
    );

    return true;
  }

  const routes = {
    [prefix + "/open"]: {
      status: 200,
      execute: (input) => queue.openSession(input),
    },
    [prefix + "/exec"]: {
      status: 202,
      execute: (input) => queue.executeSession(input),
    },
    [prefix + "/close"]: {
      status: 200,
      execute: (input) => queue.closeSession(input),
    },
  };

  const route = Object.hasOwn(routes, url.pathname)
    ? routes[url.pathname]
    : null;

  if (req.method !== "POST" || !route) {
    req.resume();
    reply(405, { error: "Method not allowed" });
    return true;
  }

  const chunks = [];
  let size = 0;

  for await (const chunk of req) {
    size += chunk.length;

    if (size > 65536) {
      req.destroy();
      return true;
    }

    chunks.push(chunk);
  }

  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));

  reply(route.status, route.execute(input));

  return true;
}
