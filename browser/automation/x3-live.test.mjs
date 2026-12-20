import assert from "node:assert/strict";
import test from "node:test";
import { selectHomeTarget } from "./x3-cdp.mjs";
import { inspectNativeX3, summarizeX3 } from "./x3-live.mjs";

const target = {
  type: "page",
  url: "https://x.com/home",
  webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/page/ABC",
};
const root = {
  shadowRoots: [
    {
      shadowRootType: "closed",
      children: [
        {
          localName: "button",
          backendNodeId: 42,
          attributes: ["aria-label", "X3 settings", "title", "SECRET"],
        },
        {
          localName: "dialog",
          children: [
            { localName: "button", attributes: ["role", "tab"] },
            {
              localName: "input",
              attributes: ["role", "switch", "value", "SECRET"],
            },
          ],
        },
      ],
    },
  ],
};

function fakeCDP({ missing = [], tree = root, hidden = false } = {}) {
  const calls = [];
  return {
    calls,
    async send(method, params) {
      calls.push(method);
      switch (method) {
        case "DOM.getDocument":
          return { root: { nodeId: 1 } };
        case "DOM.querySelector":
          return {
            nodeId: missing.some((selector) =>
              params.selector.includes(selector),
            )
              ? 0
              : 2,
          };
        case "Page.getLayoutMetrics":
          return { cssVisualViewport: { clientWidth: 430, clientHeight: 932 } };
        case "DOM.describeNode":
          assert.equal(params.pierce, true);
          return { node: tree };
        case "DOM.getBoxModel":
          assert.equal(params.backendNodeId, 42);
          if (hidden) throw new Error("Hidden");
          return { model: { width: 32, height: 32 } };
        default:
          throw new Error("Unexpected CDP method: " + method);
      }
    },
  };
}

test("selects only local Chrome page-level CDP for an existing X home tab", () => {
  assert.equal(selectHomeTarget([target]), target);
  for (const override of [
    { type: "service_worker" },
    { url: "https://x.com.example.org/home" },
    { url: "https://x.com/i/flow/login" },
    { webSocketDebuggerUrl: "ws://evil.example:9222/devtools/page/ABC" },
    { webSocketDebuggerUrl: "ws://127.0.0.1:9222/devtools/browser/ABC" },
  ])
    assert.equal(selectHomeTarget([{ ...target, ...override }]), null);
});

test("closed shadow summary exposes fixed control counts, not text or attribute values", () => {
  assert.deepEqual(summarizeX3(root), {
    launchBackendNodeId: 42,
    shadow: "closed",
    controls: { launch: true, dialogs: 1, tabs: 1, switches: 1 },
    truncated: false,
  });
});

test("native inspection passes only with authenticated timeline and rendered X3", async () => {
  const cdp = fakeCDP();
  const result = await inspectNativeX3(cdp);
  assert.equal(result.status, "passed");
  assert.deepEqual(result.evidence.viewport, { width: 430, height: 932 });
  assert.equal(result.evidence.shadow, "closed");
  assert.equal(result.evidence.launchRendered, true);
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
  assert.ok(
    cdp.calls.every((method) =>
      /^(DOM\.(getDocument|querySelector|describeNode|getBoxModel)|Page\.getLayoutMetrics)$/.test(
        method,
      ),
    ),
  );
});

test("missing auth, timeline, native mount, or launch are independently blocked", async () => {
  for (const [options, reason] of [
    [{ missing: ["SideNav_AccountSwitcher"] }, "authentication-not-confirmed"],
    [{ missing: ['data-testid="tweet"'] }, "timeline-not-ready"],
    [{ missing: ["#x3-root"] }, "x3-root-missing"],
    [{ tree: {} }, "shadow-root-missing"],
    [
      { tree: { shadowRoots: [{ shadowRootType: "closed" }] } },
      "x3-controls-missing",
    ],
    [{ hidden: true }, "x3-launch-not-rendered"],
  ]) {
    const result = await inspectNativeX3(fakeCDP(options));
    assert.equal(result.status, "blocked");
    assert.equal(result.reason, reason);
  }
});
