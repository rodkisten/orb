import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { handleFlowCommit } from "../src/flow-commit.ts";
import { reply } from "../../../core/contracts.ts";

const token = "t".repeat(32);
const parent = "a".repeat(40);
const candidate = "b".repeat(40);
const env = {
  ORB_FLOW_API_TOKEN: token,
  CF_ACCESS_FLOW_AUD: "flow-audience",
  CF_ACCESS_TEAM_DOMAIN: "orb.cloudflareaccess.com",
};
const input = {
  repository: "rodkisten/orb",
  branch: "feat/orb-flow",
  expectedHeadSha: parent,
  operationId: "flow-test-1234",
  message: "test",
  files: [{ path: "README.md", content: "hello" }],
};
const gate = { commitSha: candidate, passed: true, effectiveHeadSha: parent };

function harness(result = reply(gate), identity = "service") {
  const calls = [];

  return {
    calls,
    deps: {
      identity: async (request, bindings) => {
        assert.equal(bindings.CF_ACCESS_AUD, env.CF_ACCESS_FLOW_AUD);
        assert.equal(request.headers.get("cookie"), null);

        return identity;
      },
      createHandler: (_env, snapshot, phase) => async (args) => {
        assert.equal(snapshot, undefined);
        calls.push({ args, phase });

        return result;
      },
    },
  };
}

function request(route, body, headers = {}, method = "POST") {
  return new Request("https://api.example.test/flow/commit/" + route, {
    method,
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
      "cf-access-jwt-assertion": "signed",
      ...headers,
    },
    body: method === "POST" ? JSON.stringify(body) : undefined,
  });
}

test("bridge gate requires dedicated bearer and signed Access identity", async () => {
  const h = harness();

  for (const headers of [
    { authorization: "Bearer wrong" },
    { "cf-access-jwt-assertion": "" },
  ]) {
    const res = await handleFlowCommit(
      request("gate", input, headers),
      env,
      h.deps,
    );

    assert.equal(res.status, 401);
  }

  const denied = harness(reply(gate), null);

  assert.equal(
    (await handleFlowCommit(request("gate", input), env, denied.deps)).status,
    401,
  );
  assert.deepEqual(h.calls, []);
  assert.deepEqual(denied.calls, []);
});

test("gate returns only the immutable proof and disallows default branch opt-in", async () => {
  const h = harness();
  const res = await handleFlowCommit(request("gate", input), env, h.deps);

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    ...gate,
    rebased: false,
    formatSkipped: false,
  });
  assert.equal(h.calls[0].args.allowDefaultBranch, false);
  assert.deepEqual(h.calls[0].phase, { kind: "gate", dryRun: false });

  const rejected = await handleFlowCommit(
    request("gate", { ...input, allowDefaultBranch: true }),
    env,
    h.deps,
  );

  assert.equal(rejected.status, 400);
  assert.equal(h.calls.length, 1);
});

test("dry-run gates preserve intent and cannot enter publish", async () => {
  const h = harness();
  const dryRun = { ...input, dryRun: true };

  assert.equal(
    (await handleFlowCommit(request("gate", dryRun), env, h.deps)).status,
    200,
  );
  assert.deepEqual(h.calls[0].phase, { kind: "gate", dryRun: true });
  assert.equal(
    (
      await handleFlowCommit(
        request("publish", { input: dryRun, gate }),
        env,
        h.deps,
      )
    ).status,
    409,
  );
  assert.equal(h.calls.length, 1);
});

test("publication is pinned to the passed candidate and rejects mismatched results", async () => {
  const h = harness(reply({ sha: candidate }));
  const res = await handleFlowCommit(
    request("publish", { input, gate }),
    env,
    h.deps,
  );

  assert.deepEqual(await res.json(), { sha: candidate, reachable: true });
  assert.deepEqual(h.calls[0].phase, {
    kind: "publish",
    candidateSha: candidate,
  });

  const wrong = harness(reply({ sha: parent }));

  assert.equal(
    (
      await handleFlowCommit(
        request("publish", { input, gate }),
        env,
        wrong.deps,
      )
    ).status,
    503,
  );
  assert.equal(
    (
      await handleFlowCommit(
        request("publish", { input, gate: { ...gate, passed: false } }),
        env,
        h.deps,
      )
    ).status,
    409,
  );
  assert.equal(h.calls.length, 1);
});

test("pending, formatted and blocked candidates have stable retry status", async () => {
  for (const code of [
    "ORB_QUALITY_GATE_FORMAT_PENDING",
    "ORB_QUALITY_GATE_FORMAT_APPLIED",
    "ORB_QUALITY_GATE_PENDING",
  ]) {
    const h = harness(reply({ code }));
    const res = await handleFlowCommit(request("gate", input), env, h.deps);

    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { code });
  }

  const h = harness(reply({ code: "ORB_QUALITY_GATE_FAILED" }, true));

  assert.equal(
    (await handleFlowCommit(request("gate", input), env, h.deps)).status,
    409,
  );
});

test("deployment stays fail-closed before any publication and bodies are bounded", async () => {
  const h = harness();

  for (const [route, payload, expected] of [
    ["gate", { ...input, deploy: true }, 409],
    ["deploy", { input, published: { sha: candidate, reachable: true } }, 409],
    [
      "gate",
      { ...input, files: [{ path: "a", content: "x".repeat(131072) }] },
      413,
    ],
    ["gate", { ...input, operationId: undefined }, 400],
  ]) {
    const res = await handleFlowCommit(request(route, payload), env, h.deps);

    assert.equal(res.status, expected);
  }

  assert.deepEqual(h.calls, []);
});

test("both journal paths return gate evidence before any ref mutation", async () => {
  const source = await readFile(
    new URL("../src/mcp/git.ts", import.meta.url),
    "utf8",
  );
  // Quote- and layout-agnostic: pin the two gate returns and their ordering
  // against the ref mutation, not the formatter's quoting or line breaking.
  const gateReturns = [
    ...source.matchAll(
      /if \(phase\?\.kind === ['"]gate['"]\)\s*return reply\(/g,
    ),
  ];

  assert.equal(gateReturns.length, 2);
  assert.equal(
    [...source.matchAll(/phase\?\.kind === ['"]gate['"]/g)].length,
    5,
    "gate phase is inspected in five places",
  );

  for (const returned of gateReturns) {
    // `String.search` ignores a start offset, so slice first to keep the
    // "the ref PATCH comes after this gate return" ordering meaningful.
    const fromGate = source.slice(returned.index);
    const nextPatch = fromGate.search(/await api\(refPath, ['"]PATCH['"]/);

    assert.ok(nextPatch > 0, "a ref PATCH follows the gate return");
    assert.match(fromGate.slice(0, nextPatch), /passed: true/);
  }

  assert.match(
    source,
    /phase\?\.kind === ['"]publish['"]\s*&&\s*existing\.commit_sha !== phase\.candidateSha/,
  );
  assert.match(source, /FLOW_PREPARED_OPERATION_REQUIRED/);
  assert.match(source, /flow-staged-v1/);
});

test("configured deploy verifies an already-published SHA without invoking publish", async () => {
  const configured = {
    ...env,
    ORB_FLOW_DELIVERY_POLICY: JSON.stringify({
      repository: "rodkisten/orb",
      branch: input.branch,
      ciWorkflow: "ci.yml",
      deployWorkflow: "deploy.yml",
      requiredJobs: ["api"],
    }),
  };
  const body = {
    input: { ...input, deploy: true },
    published: { sha: candidate, reachable: true },
  };
  const h = harness(reply({ sha: candidate }));

  h.deps.verifyDelivery = async (_env, _policy, sha) => ({
    state: "confirmed",
    sha,
  });

  const response = await handleFlowCommit(
    request("deploy", body),
    configured,
    h.deps,
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    confirmed: true,
    deployedSha: candidate,
    rollback: false,
  });
  assert.equal(h.calls[0].phase.kind, "verify");
  assert.equal(h.calls[0].phase.candidateSha, candidate);
  assert.match(h.calls[0].phase.deliveryPolicy, /^[a-f0-9]{64}$/);
  h.deps.verifyDelivery = async () => ({ state: "pending" });
  assert.equal(
    (await handleFlowCommit(request("deploy", body), configured, h.deps))
      .status,
    503,
  );

  const wrong = harness(reply({ sha: parent }));

  wrong.deps.verifyDelivery = () => assert.fail("must not observe wrong SHA");
  assert.equal(
    (await handleFlowCommit(request("deploy", body), configured, wrong.deps))
      .status,
    503,
  );
});
