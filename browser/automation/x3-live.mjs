import { connectPage, selectHomeTarget } from "./x3-cdp.mjs";
import { inspectXBootstrap } from "./x-bootstrap.mjs";
import { inspectSemanticDom } from "./semantic-engine.mjs";

const mode = "native-scriptcat-read-only";
const accountSelector = [
  '[data-testid="SideNav_AccountSwitcher_Button"]',
  '[data-testid="AppTabBar_Profile_Link"]',
  'a[data-testid="AppTabBar_DirectMessage_Link"]',
].join(", ");

function attribute(node, name) {
  const attrs = node.attributes ?? [];
  for (let index = 0; index < attrs.length; index += 2) {
    if (attrs[index] === name) return attrs[index + 1];
  }
  return undefined;
}

export function summarizeX3(root) {
  const shadows = root.shadowRoots ?? [];
  const nodes = [...shadows];
  let launch;
  let dialogs = 0;
  let tabs = 0;
  let switches = 0;
  let inspected = 0;
  while (nodes.length && inspected < 5000) {
    const node = nodes.pop();
    inspected++;
    if (
      node.localName === "button" &&
      attribute(node, "aria-label") === "X3 settings"
    )
      launch = node;
    if (node.localName === "dialog") dialogs++;
    if (attribute(node, "role") === "tab") tabs++;
    if (attribute(node, "role") === "switch") switches++;
    nodes.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
  }
  return {
    launchBackendNodeId: launch?.backendNodeId,
    shadow: shadows.some((node) => node.shadowRootType === "closed")
      ? "closed"
      : shadows.length
        ? "open"
        : "missing",
    controls: { launch: Boolean(launch), dialogs, tabs, switches },
    truncated: nodes.length > 0,
  };
}

export async function inspectNativeX3(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const query = async (selector) => {
    const result = await cdp.send("DOM.querySelector", {
      nodeId: root.nodeId,
      selector,
    });
    return result.nodeId;
  };
  const [account, timeline, tweet, host, metrics] = await Promise.all([
    query(accountSelector),
    query('[data-testid="primaryColumn"]'),
    query('[data-testid="tweet"]'),
    query("#x3-root"),
    cdp.send("Page.getLayoutMetrics"),
  ]);
  const viewport = metrics.cssVisualViewport ?? metrics.cssLayoutViewport;
  const evidence = {
    authenticated: Boolean(account),
    timeline: Boolean(timeline),
    tweet: Boolean(tweet),
    x3Root: Boolean(host),
    viewport: viewport
      ? { width: viewport.clientWidth, height: viewport.clientHeight }
      : null,
    shadow: "missing",
    controls: { launch: false, dialogs: 0, tabs: 0, switches: 0 },
    launchRendered: false,
    truncated: false,
  };
  if (host) {
    // Inspect only the userscript host; never serialize the surrounding timeline.
    const { node } = await cdp.send("DOM.describeNode", {
      nodeId: host,
      depth: -1,
      pierce: true,
    });
    const { launchBackendNodeId, ...summary } = summarizeX3(node);
    Object.assign(evidence, summary);
    if (launchBackendNodeId) {
      try {
        const { model } = await cdp.send("DOM.getBoxModel", {
          backendNodeId: launchBackendNodeId,
        });
        evidence.launchRendered = model.width > 0 && model.height > 0;
      } catch {
        // CDP has no box model for a hidden or detached element.
      }
    }
  }
  const reason = !evidence.authenticated
    ? "authentication-not-confirmed"
    : !evidence.timeline || !evidence.tweet
      ? "timeline-not-ready"
      : !evidence.viewport?.width || !evidence.viewport?.height
        ? "viewport-unavailable"
        : !evidence.x3Root
          ? "x3-root-missing"
          : evidence.shadow === "missing"
            ? "shadow-root-missing"
            : !evidence.controls.launch || !evidence.controls.dialogs
              ? "x3-controls-missing"
              : !evidence.launchRendered
                ? "x3-launch-not-rendered"
                : evidence.truncated
                  ? "inspection-truncated"
                  : null;
  return {
    status: reason ? "blocked" : "passed",
    ...(reason ? { reason } : {}),
    mode,
    evidence,
  };
}

export async function runX3Live() {
  let cdp;
  try {
    const response = await fetch("http://127.0.0.1:9222/json/list", {
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    if (!response.ok)
      return { status: "blocked", reason: "cdp-unavailable", mode };
    const target = selectHomeTarget(await response.json());
    if (!target)
      return { status: "blocked", reason: "home-tab-not-open", mode };
    cdp = await connectPage(target);
    const result = await inspectNativeX3(cdp);
    try {
      result.semantic = await inspectSemanticDom(cdp);
    } catch {
      result.semantic = {
        version: 1,
        classification: "inspection-unavailable",
        authentication: "unconfirmed",
        timeline: "unconfirmed",
      };
    }

    if (
      ["authentication-not-confirmed", "timeline-not-ready"].includes(
        result.reason,
      )
    ) {
      try {
        result.bootstrap = await inspectXBootstrap(cdp);
      } catch {
        result.bootstrap = { classification: "diagnostics-unavailable" };
      }
    }
    return result;
  } catch {
    return { status: "blocked", reason: "cdp-inspection-unavailable", mode };
  } finally {
    cdp?.close();
  }
}
