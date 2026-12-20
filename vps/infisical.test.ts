import assert from "node:assert/strict";
import { test } from "node:test";
import { vpsEnvironment } from "./infisical";

const local = {
  ORB_VPS_SECRET_PROVIDER: "infisical",
  INFISICAL_PROJECT_ID: "test-project",
  INFISICAL_API_URL: "http://127.0.0.1:8093/api",
};

test("uses local Universal Auth and loads only supported keys from prod/orb", async () => {
  const paths: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    paths.push(url.pathname);
    assert.equal(url.origin, "http://127.0.0.1:8093");
    assert.equal(init?.redirect, "error");
    assert.ok(init?.signal);
    if (init?.method === "POST")
      return Response.json({ accessToken: "test-token" });
    assert.equal(
      new Headers(init?.headers).get("authorization"),
      "Bearer test-token",
    );
    assert.equal(url.searchParams.get("secretPath"), "/orb");
    assert.equal(url.searchParams.get("environment"), "prod");
    assert.equal(url.searchParams.get("include_imports"), "false");
    return Response.json({
      secrets: [
        {
          secretKey: "ORB_GITHUB_APP_PRIVATE_KEY",
          secretValue: "line1\nline2",
        },
        { secretKey: "UNRELATED", secretValue: "ignored" },
      ],
    });
  };
  const result = await vpsEnvironment(
    {
      ...local,
      INFISICAL_CLIENT_ID: "test-id",
      INFISICAL_CLIENT_SECRET: "test-secret",
      ORB_VPS_MCP_TOKEN: "stale",
    },
    fetcher,
  );
  assert.deepEqual(paths, [
    "/api/v1/auth/universal-auth/login",
    "/api/v3/secrets/raw",
  ]);
  assert.equal(result.ORB_GITHUB_APP_PRIVATE_KEY, "line1\nline2");
  assert.equal(result.ORB_VPS_MCP_TOKEN, undefined);
  assert.equal(result.UNRELATED, undefined);
});

test("fails closed on permission errors without disclosing response content", async () => {
  let calls = 0;
  await assert.rejects(
    vpsEnvironment({ ...local, INFISICAL_TOKEN: "test-token" }, async () => {
      calls++;
      return new Response("sensitive", { status: 403 });
    }),
    { message: "Infisical /api/v3/secrets/raw: HTTP 403" },
  );
  assert.equal(calls, 1);
});

test("refuses nonlocal Infisical destinations", async () => {
  await assert.rejects(
    vpsEnvironment({ ...local, INFISICAL_API_URL: "https://example.com" }),
    /loopback HTTP URL/,
  );
});
