import assert from "node:assert/strict";
import test from "node:test";
import { probeInfisicalCredentials } from "../src/infisical-probe.mjs";

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("validates compatibility token directly against the local API", async () => {
  const calls = [];
  const result = await probeInfisicalCredentials(
    { INFISICAL_TOKEN: "st.compatibility-token-1234567890" },
    "http://127.0.0.1:8093",
    {
      fetcher: async (url, init) => {
        calls.push({ url: String(url), authorization: init.headers?.Authorization });
        assert.match(String(url), /\/api\/v3\/secrets\/raw/);
        assert.equal(
          init.headers.Authorization,
          "Bearer st.compatibility-token-1234567890",
        );
        return response({
          secrets: [
            {
              secretKey: "ORB_GITHUB_APP_ID",
              secretValue: "6007721",
            },
          ],
        });
      },
    },
  );

  assert.deepEqual(result, {
    configured: true,
    authMode: "token",
    localLogin: "succeeded",
    secretsStatus: 200,
    canReadOrbSecrets: true,
  });
  assert.equal(calls.length, 1);
});

test("validates universal auth and then reads the scoped secrets", async () => {
  const calls = [];
  const result = await probeInfisicalCredentials(
    {
      INFISICAL_CLIENT_ID: "client-id-12345678",
      INFISICAL_CLIENT_SECRET: "client-secret-1234567890",
    },
    "http://127.0.0.1:8093",
    {
      fetcher: async (url, init) => {
        calls.push(String(url));

        if (String(url).endsWith("/api/v1/auth/universal-auth/login")) {
          assert.equal(init.method, "POST");
          return response({ accessToken: "runtime-access-token" });
        }

        assert.match(String(url), /\/api\/v3\/secrets\/raw/);
        assert.equal(
          init.headers.Authorization,
          "Bearer runtime-access-token",
        );
        return response({
          secrets: [
            {
              secretKey: "ORB_GITHUB_APP_ID",
              secretValue: "6007721",
            },
          ],
        });
      },
    },
  );

  assert.equal(calls.length, 2);
  assert.deepEqual(result, {
    configured: true,
    authMode: "universal-auth",
    localLogin: "succeeded",
    secretsStatus: 200,
    canReadOrbSecrets: true,
  });
});

test("reports scoped secret rejection without exposing credentials", async () => {
  const secret = "st.compatibility-token-0987654321";
  const result = await probeInfisicalCredentials(
    { INFISICAL_TOKEN: secret },
    "http://127.0.0.1:8093",
    {
      fetcher: async () => response({ message: "Unauthorized" }, 401),
    },
  );

  assert.deepEqual(result, {
    configured: true,
    authMode: "token",
    localLogin: "succeeded",
    secretsStatus: 401,
    canReadOrbSecrets: false,
  });
  assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
});

test("reports missing credentials without attempting a request", async () => {
  let called = false;
  const result = await probeInfisicalCredentials(
    {},
    "http://127.0.0.1:8093",
    {
      fetcher: async () => {
        called = true;
        throw new Error("must not fetch");
      },
    },
  );

  assert.equal(called, false);
  assert.deepEqual(result, {
    configured: false,
    authMode: "none",
    localLogin: "missing_credentials",
    canReadOrbSecrets: false,
  });
});
