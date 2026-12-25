const captureHosts = new Set([
  "x.com",
  "www.x.com",
  "api.x.com",
  "twitter.com",
  "www.twitter.com",
  "api.twitter.com",
]);
const resourceTypes = new Set([
  "Document",
  "XHR",
  "Fetch",
  "Script",
  "Other",
  "WebSocket",
  "EventSource",
  "Preflight",
]);
const eventTypes = new Set([
  "Network.requestWillBeSent",
  "Network.responseReceived",
  "Network.loadingFinished",
  "Network.loadingFailed",
  "Network.requestServedFromCache",
  "Network.webSocketCreated",
  "Network.webSocketFrameReceived",
  "Network.eventSourceMessageReceived",
]);

export function isCaptureHost(hostname) {
  return captureHosts.has(hostname);
}

function increment(counts, key) {
  counts[key] = (counts[key] ?? 0) + 1;
}

function resourceType(value) {
  return resourceTypes.has(value) ? value : "Other";
}

function originCategory(value) {
  try {
    const url = new URL(value);

    if (url.protocol !== "https:") return "other";

    return isCaptureHost(url.hostname) ? "x" : "other";
  } catch {
    return "invalid";
  }
}

function mimeCategory(value) {
  if (typeof value !== "string") return "unknown";

  const mime = value.toLowerCase();

  if (mime.includes("json")) return "json";

  if (mime.includes("html")) return "html";

  if (mime.includes("javascript")) return "javascript";

  if (mime.includes("event-stream")) return "event-stream";

  if (mime.includes("protobuf")) return "protobuf";

  return "other";
}

function responseCategories(params) {
  const response = params?.response;

  return [
    `origin:${originCategory(response?.url)}`,
    `resource:${resourceType(params?.type)}`,
    `mime:${mimeCategory(response?.mimeType)}`,
    response?.fromDiskCache === true ? "cache:disk" : "cache:not-disk",
    response?.fromServiceWorker === true
      ? "service-worker:yes"
      : "service-worker:no",
    response?.fromPrefetchCache === true ? "prefetch:yes" : "prefetch:no",
  ];
}

export function createTransportCoverage() {
  const events = {};
  const responses = {};

  let total = 0;
  let saturated = false;

  function observe(method, params) {
    if (!eventTypes.has(method)) return;

    if (total >= 20000) {
      saturated = true;

      return;
    }

    total++;
    increment(events, method);

    if (method === "Network.responseReceived") {
      for (const key of responseCategories(params)) {
        increment(responses, key);
      }
    }
  }

  function snapshot() {
    return {
      total,
      saturated,
      events: { ...events },
      responses: { ...responses },
    };
  }

  return { observe, snapshot };
}
