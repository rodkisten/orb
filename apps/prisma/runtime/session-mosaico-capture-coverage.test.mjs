import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createTransportCoverage,
  isCaptureHost,
} from "./session-mosaico-capture-coverage.mjs";

test("capture hosts include canonical and www variants", () => {
  for (const host of [
    "x.com",
    "www.x.com",
    "api.x.com",
    "twitter.com",
    "www.twitter.com",
    "api.twitter.com",
  ]) {
    assert.equal(isCaptureHost(host), true);
  }

  assert.equal(isCaptureHost("x.com.example.com"), false);
  assert.equal(isCaptureHost("example.com"), false);
});

test("transport coverage counts response categories without private data", () => {
  const coverage = createTransportCoverage();

  coverage.observe("Network.responseReceived", {
    requestId: "private-request",
    type: "Fetch",
    response: {
      url: "https://www.x.com/private?token=private-token",
      mimeType: "application/json",
      fromDiskCache: true,
      fromServiceWorker: true,
    },
  });

  coverage.observe("Network.webSocketFrameReceived", {
    response: { payloadData: "private-payload" },
  });

  const result = coverage.snapshot();

  assert.equal(result.total, 2);
  assert.equal(result.responses["origin:x"], 1);
  assert.equal(result.responses["resource:Fetch"], 1);
  assert.equal(result.responses["mime:json"], 1);
  assert.equal(result.responses["cache:disk"], 1);
  assert.equal(result.responses["service-worker:yes"], 1);

  assert.equal(result.events["Network.webSocketFrameReceived"], 1);

  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("transport coverage counts document and cache events", () => {
  const coverage = createTransportCoverage();

  coverage.observe("Network.responseReceived", {
    type: "Document",
    response: {
      url: "https://x.com/i/history/likes",
      mimeType: "text/html",
    },
  });

  coverage.observe("Network.requestServedFromCache", {});

  const result = coverage.snapshot();

  assert.equal(result.responses["resource:Document"], 1);
  assert.equal(result.responses["mime:html"], 1);
  assert.equal(result.events["Network.requestServedFromCache"], 1);
});

test("transport coverage rejects unbounded category names", () => {
  const coverage = createTransportCoverage();

  coverage.observe("Network.privateEvent", {});

  coverage.observe("Network.responseReceived", {
    type: "private-type",
    response: {
      url: "invalid-private-url",
      mimeType: "private-mime",
    },
  });

  const result = coverage.snapshot();

  assert.equal(result.total, 1);
  assert.equal(result.responses["resource:Other"], 1);
  assert.equal(result.responses["origin:invalid"], 1);
  assert.equal(JSON.stringify(result).includes("private"), false);
});

test("transport coverage is bounded and snapshots are independent", () => {
  const coverage = createTransportCoverage();

  for (let index = 0; index < 20001; index++) {
    coverage.observe("Network.loadingFinished", {});
  }

  const first = coverage.snapshot();

  assert.equal(first.total, 20000);
  assert.equal(first.saturated, true);

  first.events["Network.loadingFinished"] = 0;

  assert.equal(coverage.snapshot().events["Network.loadingFinished"], 20000);
});
