import assert from "node:assert/strict";
import test from "node:test";
import {
  classifyBootstrap,
  createBootstrapObserver,
  inspectXBootstrap,
} from "./x-bootstrap.mjs";

test("distinguishes empty root, login controls, retry, loading and selector drift", () => {
  const cases = [
    [{ login: true }, "login-ui-present"],
    [{ reactRoot: true, reactChildren: 0 }, "react-root-empty"],
    [{ retry: true, reactRoot: true, reactChildren: 1 }, "retry-ui-present"],
    [{ progress: true }, "loading-indicator-present"],
    [{ article: true, main: true }, "timeline-content-present"],
    [{ reactRoot: true, reactChildren: 1 }, "react-shell-without-main"],
    [{}, "document-without-x-app"],
    [{ main: true, accountNavigation: true }, "timeline-markers-missing"],
  ];
  for (const [dom, expected] of cases)
    assert.equal(classifyBootstrap(dom), expected);
  assert.notEqual(
    classifyBootstrap({ login: true, accountNavigation: true }),
    "login-ui-present",
  );
});

test("telemetry keeps only fixed categories and never exports raw events", () => {
  const observer = createBootstrapObserver();
  observer.record("Network.responseReceived", {
    type: "XHR",
    response: {
      url: "https://api.x.com/graphql/private?token=SECRET",
      status: 403,
      headers: { cookie: "SECRET" },
    },
  });
  observer.record("Network.responseReceived", {
    type: "Script",
    response: { url: "https://abs.twimg.com/SECRET", status: 200 },
  });
  observer.record("Network.responseReceived", {
    type: "SECRET",
    response: { url: "https://x.com.evil.example/SECRET", status: 429 },
  });
  observer.record("Network.loadingFailed", {
    errorText: "net::ERR_NAME_NOT_RESOLVED SECRET",
    requestId: "SECRET",
  });
  observer.record("Network.loadingFailed", {
    errorText: "SECRET",
    corsErrorStatus: { failedParameter: "SECRET" },
  });
  observer.record("Log.entryAdded", {
    entry: {
      source: "network",
      level: "error",
      text: "Failed to load resource: the server responded with a status of 403 (SECRET)",
      url: "https://x.com/SECRET",
    },
  });
  observer.record("Log.entryAdded", {
    entry: { source: "SECRET", level: "warning", text: "SECRET" },
  });
  observer.record("Runtime.exceptionThrown", {
    exceptionDetails: {
      exception: { className: "TypeError", description: "SECRET" },
    },
  });
  observer.record("Runtime.exceptionThrown", {
    exceptionDetails: {
      exception: { className: "SECRET", description: "SECRET" },
    },
  });
  observer.record("Network.requestWillBeSent", {
    request: { url: "SECRET", headers: { cookie: "SECRET" } },
  });
  observer.record("Runtime.consoleAPICalled", { args: [{ value: "SECRET" }] });
  const snapshot = observer.snapshot();
  assert.deepEqual(snapshot, {
    responses: { "x:xhr:403": 1, "assets:script:2xx": 1, "other:other:429": 1 },
    failures: { dns: 1, "cross-origin": 1 },
    logs: { "network:error:http-403": 1, "other:warning:other": 1 },
    exceptions: { TypeError: 1, other: 1 },
    truncated: false,
  });
  assert.equal(JSON.stringify(snapshot).includes("SECRET"), false);
});

test("observer enforces a finite event budget", () => {
  const observer = createBootstrapObserver();
  for (let index = 0; index < 1010; index++)
    observer.record("Network.loadingFailed", { errorText: "SECRET" });
  assert.deepEqual(observer.snapshot().failures, { other: 1000 });
  assert.equal(observer.snapshot().truncated, true);
});

test("passive read-only probe returns DOM and observed counts and removes subscriber", async () => {
  const methods = [];
  let listener;
  const cdp = {
    subscribe(callback) {
      listener = callback;
      return () => {
        listener = undefined;
      };
    },
    async send(method, params) {
      methods.push(method);
      if (method === "DOM.getDocument") return { root: { nodeId: 1 } };
      if (method === "DOM.querySelector")
        return { nodeId: params.selector === "#react-root" ? 2 : 0 };
      if (method === "DOM.querySelectorAll") return { nodeIds: [] };
      if (method === "Log.enable")
        listener("Log.entryAdded", {
          entry: {
            source: "network",
            level: "error",
            text: "net::ERR_BLOCKED_BY_CLIENT SECRET",
          },
        });
      if (method === "Network.enable")
        listener("Network.responseReceived", {
          type: "Script",
          response: { status: 500, url: "https://abs.twimg.com/SECRET" },
        });
      if (method === "Runtime.enable")
        listener("Runtime.exceptionThrown", {
          exceptionDetails: {
            exception: { className: "ReferenceError", description: "SECRET" },
          },
        });
      return {};
    },
  };
  const result = await inspectXBootstrap(cdp, { sampleMs: 0 });
  assert.equal(result.classification, "react-root-empty");
  assert.equal(result.dom.reactChildren, 0);
  assert.equal(result.telemetry.logs["network:error:blocked-by-client"], 1);
  assert.equal(result.telemetry.responses["assets:script:5xx"], 1);
  assert.equal(result.telemetry.exceptions.ReferenceError, 1);
  assert.equal(listener, undefined);
  assert.ok(
    methods.every((method) =>
      /^(DOM\.(getDocument|querySelector|querySelectorAll)|(Log|Network|Runtime)\.enable)$/.test(
        method,
      ),
    ),
  );
  assert.equal(JSON.stringify(result).includes("SECRET"), false);
});
