const operationPattern = /^[A-Za-z][A-Za-z0-9_]{0,79}$/;

const allowedHosts = new Set([
  "x.com",
  "www.x.com",
  "twitter.com",
  "www.twitter.com",
  "api.x.com",
  "api.twitter.com",
]);

const knownVariables = [
  "userId",
  "listId",
  "cursor",
  "count",
  "folderId",
  "bookmarkFolderId",
];

function describeVariables(url) {
  const values = url.searchParams.getAll("variables");

  if (!values.length) {
    return { state: "absent", keys: [] };
  }

  if (values.length !== 1 || values[0].length > 16384) {
    return { state: "invalid", keys: [] };
  }

  try {
    const value = JSON.parse(values[0]);

    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { state: "invalid", keys: [] };
    }

    return {
      state: "valid",
      keys: knownVariables.filter((key) => Object.hasOwn(value, key)),
    };
  } catch {
    return { state: "invalid", keys: [] };
  }
}

export function describeNetworkResponse(url, status) {
  if (
    url.protocol !== "https:" ||
    !allowedHosts.has(url.hostname) ||
    url.username ||
    url.password ||
    url.port
  ) {
    return null;
  }

  const match = url.pathname.match(
    /^\/(?:i\/api\/)?graphql\/[^/]+\/([^/]+)\/?$/,
  );

  if (!match) {
    return /^\/(?:i\/api\/|1\.1\/|2\/)/.test(url.pathname)
      ? { transport: "other-api", status }
      : null;
  }

  return {
    transport: "graphql",
    operation: operationPattern.test(match[1]) ? match[1] : "unknown",
    status,
    variables: describeVariables(url),
  };
}

export function describeCapturePath(pathname) {
  const path = String(pathname ?? "")
    .toLowerCase()
    .replace(/\/+$/, "");

  const routes = {
    "/i/bookmarks": "bookmarks",
    "/i/bookmarks/all": "bookmarks-all",
    "/i/history/bookmarks": "history-bookmarks",
    "/i/history/likes": "history-likes",
    "/i/bookmarks/likes": "bookmarks-likes",
    "/i/likes": "likes",
    "/i/history": "history",
    "/home": "home",
  };

  if (Object.hasOwn(routes, path)) return routes[path];

  if (/^\/i\/lists\/\d{1,30}$/.test(path)) return "list";
  if (/^\/i\/bookmarks\/\d{1,30}$/.test(path)) return "bookmark-folder";
  if (/^\/[a-z0-9_]{1,15}\/likes$/.test(path)) return "profile-likes";

  return "unknown";
}

export function createDiscoveryReporter(event, sink = console.log) {
  const seen = new Set();

  return (metadata) => {
    if (!metadata || seen.size >= 64) return;

    const signature = JSON.stringify(metadata);

    if (seen.has(signature)) return;

    seen.add(signature);

    try {
      sink(
        JSON.stringify({
          service: "prisma-capture-discovery",
          event,
          ...metadata,
        }),
      );
    } catch {
      // Discovery must never affect capture behavior.
    }
  };
}
