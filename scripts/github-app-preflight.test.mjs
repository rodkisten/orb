import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";
import { validateGitHubAppCredentials } from "./github-app-preflight.mjs";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
  publicKeyEncoding: { type: "spki", format: "pem" },
});

const env = {
  ORB_GITHUB_APP_ID: "6007721",
  ORB_GITHUB_APP_INSTALLATION_ID: "187843132",
  ORB_GITHUB_APP_PRIVATE_KEY: privateKey,
};

function response(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

test("accepts one coherent GitHub App identity", async () => {
  const requests = [];
  const result = await validateGitHubAppCredentials(env, {
    fetcher: async (url, init) => {
      requests.push({ url, authorization: init.headers.Authorization });
      if (url.endsWith("/app"))
        return response({ id: 6007721, slug: "orbot", name: "Orbot" });
      if (url.endsWith("/app/installations/187843132"))
        return response({
          id: 187843132,
          app_id: 6007721,
          account: { login: "rodkisten" },
        });
      throw new Error("Unexpected URL " + url);
    },
  });

  assert.deepEqual(result, {
    appId: 6007721,
    appSlug: "orbot",
    installationId: 187843132,
    account: "rodkisten",
  });
  assert.equal(requests.length, 2);
  assert.ok(
    requests.every(({ authorization }) =>
      authorization.startsWith("Bearer "),
    ),
  );
});

test("rejects an App ID that does not match the private key identity", async () => {
  await assert.rejects(
    validateGitHubAppCredentials(env, {
      fetcher: async (url) => {
        assert.ok(url.endsWith("/app"));
        return response({ id: 5784353, slug: "ploocky", name: "ploocky" });
      },
    }),
    /GitHub App ID does not match the supplied private key/,
  );
});

test("turns installation 404 into a credential-coherence error", async () => {
  await assert.rejects(
    validateGitHubAppCredentials(env, {
      fetcher: async (url) => {
        if (url.endsWith("/app"))
          return response({ id: 6007721, slug: "orbot", name: "Orbot" });
        return response({ message: "Not Found" }, 404);
      },
    }),
    /GitHub installation ID does not belong to the authenticated App/,
  );
});

test("rejects inconsistent installation metadata", async () => {
  await assert.rejects(
    validateGitHubAppCredentials(env, {
      fetcher: async (url) => {
        if (url.endsWith("/app"))
          return response({ id: 6007721, slug: "orbot", name: "Orbot" });
        return response({
          id: 187843132,
          app_id: 5784353,
          account: { login: "rodkisten" },
        });
      },
    }),
    /GitHub App installation metadata is inconsistent/,
  );
});
