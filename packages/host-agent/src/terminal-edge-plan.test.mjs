import test from "node:test";
import assert from "node:assert/strict";
import {
  planAccess,
  planIngress,
  planDns,
  verifyPolicy,
  edgePaths,
} from "./terminal-edge-plan.mjs";
const id = "12345678-1234-1234-1234-123456789abc";
const aud = "a".repeat(64);
function fixture() {
  const route = (hostname, port, tag) => ({
    hostname,
    service: "http://127.0.0.1:" + port,
    originRequest: {
      access: {
        required: true,
        teamName: "photointel",
        audTag: [tag.repeat(64)],
      },
      connectTimeout: 5,
    },
  });
  return {
    version: 3,
    config: {
      ingress: [
        route("host.orb.migos.club", 8790, "b"),
        route("browser.orb.migos.club", 6080, "c"),
        { service: "http_status:404" },
      ],
      "warp-routing": { enabled: false },
      originRequest: { connectTimeout: 12 },
    },
  };
}
test("service auth only and no permissive policy", () => {
  const { application, policy } = planAccess(id);
  assert.equal(application.domain, "terminal.migos.club");
  assert.equal(application.type, "self_hosted");
  assert.equal(
    verifyPolicy([{ ...policy, exclude: [], require: [] }], id),
    true,
  );
  for (const entries of [
    [],
    [policy, { decision: "bypass" }],
    [{ ...policy, decision: "allow" }],
    [{ ...policy, include: [{ everyone: {} }] }],
    [{ ...policy, include: [...policy.include, { everyone: {} }] }],
  ]) {
    assert.throws(() => verifyPolicy(entries, id));
  }
  assert.throws(() => planAccess("arbitrary"));
});
test("inserts protected route without mutating original config", () => {
  const source = fixture(),
    original = structuredClone(source);
  const { expectedVersion, config } = planIngress(source, aud);
  assert.equal(expectedVersion, 3);
  assert.deepEqual(source, original);
  assert.deepEqual(
    config.ingress.slice(0, 2),
    source.config.ingress.slice(0, 2),
  );
  assert.deepEqual(config.ingress.at(-1), source.config.ingress.at(-1));
  assert.deepEqual(config["warp-routing"], source.config["warp-routing"]);
  assert.deepEqual(config.originRequest, source.config.originRequest);
  assert.deepEqual(config.ingress[2], {
    hostname: "terminal.migos.club",
    service: "http://127.0.0.1:8791",
    originRequest: {
      access: { required: true, teamName: "photointel", audTag: [aud] },
    },
  });
});
test("fails closed on unexpected tunnel state", () => {
  for (const change of [
    (x) =>
      x.config.ingress.unshift({
        hostname: "*.migos.club",
        service: "http://localhost:80",
      }),
    (x) => (x.config.ingress[0].originRequest.access.required = false),
    (x) => (x.config.ingress[0].originRequest.access.audTag = [aud]),
    (x) => (x.config.ingress[0].service = "http://127.0.0.1:9999"),
    (x) => (x.config.ingress[1].hostname = x.config.ingress[0].hostname),
    (x) => x.config.ingress.pop(),
    (x) => (x.config["warp-routing"].enabled = true),
  ]) {
    const s = fixture();
    change(s);
    assert.throws(() => planIngress(s, aud));
  }
  assert.throws(() => planIngress(fixture(), "missing"));
});
test("DNS is proxied and never overwrites existing records", () => {
  assert.deepEqual(planDns([]), {
    type: "CNAME",
    name: "terminal.migos.club",
    content: "17e6ab82-d585-4270-a53d-7404ec8da6e3.cfargotunnel.com",
    proxied: true,
    ttl: 1,
  });
  assert.throws(() => planDns([{ name: "terminal.migos.club" }]));
  assert.match(edgePaths().tunnel, /17e6ab82-d585-4270-a53d-7404ec8da6e3/);
});
