// All exported diagnostics use a fixed vocabulary. Never persist raw browser events.
const selectors = Object.freeze({
  reactRoot: "#react-root",
  main: 'main, [role="main"]',
  article: 'article, [role="article"]',
  primaryColumn: '[data-testid="primaryColumn"]',
  timelineCell: '[data-testid="cellInnerDiv"]',
  tweet: '[data-testid="tweet"]',
  accountNavigation:
    '[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], [data-testid="AppTabBar_DirectMessage_Link"]',
  login:
    '[data-testid="loginButton"], a[href="/login"], a[href^="/i/flow/login"], input[autocomplete="username"], input[type="password"]',
  progress: '[role="progressbar"]',
  retry:
    '[data-testid="retry"], [data-testid="retryButton"], [data-testid="errorDetail"]',
  alert: '[role="alert"]',
});

function count(map, key) {
  map[key] = Math.min((map[key] ?? 0) + 1, 1000);
}

function hostCategory(value) {
  try {
    const hostname = new URL(value).hostname;
    if (
      hostname === "x.com" ||
      hostname.endsWith(".x.com") ||
      hostname === "twitter.com" ||
      hostname.endsWith(".twitter.com")
    )
      return "x";
    if (hostname === "twimg.com" || hostname.endsWith(".twimg.com"))
      return "assets";
  } catch {}
  return "other";
}

function httpCategory(status) {
  if (!Number.isInteger(status) || status < 100 || status > 599)
    return "unknown";
  if ([401, 403, 429].includes(status)) return String(status);
  return Math.floor(status / 100) + "xx";
}

function errorCategory(value) {
  const message = typeof value === "string" ? value.slice(0, 4096) : "";
  if (/ERR_BLOCKED_BY_CLIENT/i.test(message)) return "blocked-by-client";
  if (/content.security.policy|\bCSP\b|ERR_BLOCKED_BY_RESPONSE/i.test(message))
    return "content-policy";
  if (/\bCORS\b|cross.origin/i.test(message)) return "cross-origin";
  if (/ERR_NAME_NOT_RESOLVED|DNS_PROBE/i.test(message)) return "dns";
  if (/ERR_CERT|ERR_SSL|ERR_TLS/i.test(message)) return "tls";
  if (/ERR_TIMED_OUT|ERR_CONNECTION_TIMED_OUT|timeout/i.test(message))
    return "timeout";
  if (
    /ERR_CONNECTION|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED/i.test(
      message,
    )
  )
    return "connection";
  if (/ERR_ABORTED/i.test(message)) return "aborted";
  const httpStatus = message.match(
    /(?:status(?: code)?(?: of)?|HTTP\/?\d*(?:\.\d+)?)\s*[:=]?\s*(401|403|429|5\d\d)\b/i,
  )?.[1];
  if (httpStatus) return "http-" + httpCategory(Number(httpStatus));
  if (
    /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module/i.test(
      message,
    )
  )
    return "script-chunk";
  if (/\b(?:TypeError|ReferenceError|SyntaxError|RangeError)\b/i.test(message))
    return "javascript";
  return "other";
}

const resourceTypes = new Set([
  "Document",
  "Script",
  "XHR",
  "Fetch",
  "Stylesheet",
  "Image",
  "Font",
]);
const logSources = new Set([
  "javascript",
  "network",
  "security",
  "rendering",
  "deprecation",
  "intervention",
  "violation",
]);

export function createBootstrapObserver() {
  const replies = {};
  const failures = {};
  const logs = {};
  const exceptions = {};
  let eventCount = 0;
  let truncated = false;
  return {
    record(method, params) {
      if (
        !params ||
        ![
          "Network.responseReceived",
          "Network.loadingFailed",
          "Log.entryAdded",
          "Runtime.exceptionThrown",
        ].includes(method)
      )
        return;
      if (++eventCount > 1000) {
        truncated = true;
        return;
      }
      if (method === "Network.responseReceived") {
        const response = params.response;
        const resource = resourceTypes.has(params.type)
          ? params.type.toLowerCase()
          : "other";
        count(
          replies,
          [
            hostCategory(response?.url),
            resource,
            httpCategory(response?.status),
          ].join(":"),
        );
      } else if (method === "Network.loadingFailed") {
        const category = params.corsErrorStatus
          ? "cross-origin"
          : errorCategory(params.errorText);
        count(failures, category);
      } else if (method === "Runtime.exceptionThrown") {
        const details = params.exceptionDetails;
        const kind = details?.exception?.className;
        const allowed = [
          "TypeError",
          "ReferenceError",
          "SyntaxError",
          "RangeError",
          "Error",
          "DOMException",
        ];
        count(exceptions, allowed.includes(kind) ? kind : "other");
      } else {
        const entry = params.entry;
        if (!entry || !["error", "warning"].includes(entry.level)) return;
        const source = logSources.has(entry.source) ? entry.source : "other";
        count(logs, [source, entry.level, errorCategory(entry.text)].join(":"));
      }
    },
    snapshot() {
      return {
        responses: { ...replies },
        failures: { ...failures },
        logs: { ...logs },
        exceptions: { ...exceptions },
        truncated,
      };
    },
  };
}

export function classifyBootstrap(dom) {
  if (dom.login && !dom.accountNavigation) return "login-ui-present";
  if (dom.reactRoot && dom.reactChildren === 0) return "react-root-empty";
  if (dom.retry) return "retry-ui-present";
  if (dom.tweet || (dom.article && dom.main)) return "timeline-content-present";
  if (dom.progress) return "loading-indicator-present";
  if (dom.reactRoot && !dom.main) return "react-shell-without-main";
  if (!dom.reactRoot && !dom.main) return "document-without-x-app";
  return "timeline-markers-missing";
}

export async function inspectBootstrapDom(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const query = async (selector) =>
    Boolean(
      (await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector }))
        .nodeId,
    );
  const dom = Object.fromEntries(
    await Promise.all(
      Object.entries(selectors).map(async ([key, selector]) => [
        key,
        await query(selector),
      ]),
    ),
  );
  if (dom.reactRoot) {
    const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
      nodeId: root.nodeId,
      selector: "#react-root > *",
    });
    dom.reactChildren = Math.min(nodeIds.length, 1000);
  } else {
    dom.reactChildren = null;
  }
  return dom;
}

export async function inspectXBootstrap(cdp, { sampleMs = 1000 } = {}) {
  const observer = createBootstrapObserver();
  const unsubscribe = cdp.subscribe((method, params) =>
    observer.record(method, params),
  );
  try {
    // Log.enable includes retained browser log entries. Network events are future-only.
    const [logs, network, runtime, dom] = await Promise.all([
      cdp.send("Log.enable").then(
        () => true,
        () => false,
      ),
      cdp.send("Network.enable").then(
        () => true,
        () => false,
      ),
      cdp.send("Runtime.enable").then(
        () => true,
        () => false,
      ),
      inspectBootstrapDom(cdp),
    ]);
    await new Promise((resolve) => setTimeout(resolve, sampleMs));
    return {
      classification: classifyBootstrap(dom),
      dom,
      telemetry: {
        windowMs: sampleMs,
        logDomainEnabled: logs,
        networkDomainEnabled: network,
        runtimeDomainEnabled: runtime,
        ...observer.snapshot(),
      },
    };
  } finally {
    unsubscribe();
    // Closing our own page-level CDP socket removes its instrumentation, no reload or account action.
  }
}
