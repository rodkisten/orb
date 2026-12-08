import test from "node:test";
import assert from "node:assert/strict";
import { terminalVault } from "./terminal-secret-vault.mjs";

const key = "MANAGE_TERMINAL_GATEWAY_SECRET";
function fixture({
  rootStatus = 403,
  entries = [{ secretKey: key, secretValue: "fixture" }],
} = {}) {
  const calls = [];
  const vault = terminalVault({
    projectId: "12345678-1234-1234-1234-123456789abc",
    clientId: "fixture-id",
    clientSecret: "fixture-secret",
    fetcher: async (url, init) => {
      calls.push({ url, init });
      if (url.pathname.includes("login"))
        return Response.json({ accessToken: "fixture-token" });
      const path = url.searchParams.get("secretPath");
      if (path === "/terminal") return Response.json({ secrets: entries });
      return new Response(null, { status: path === "/" ? rootStatus : 403 });
    },
  });
  return { vault, calls };
}
test("requires verified scope before reading", async () => {
  const { vault } = fixture();
  await assert.rejects(vault.readFixed([key]));
});
test("authenticates and checks denied paths before reading", async () => {
  const { vault, calls } = fixture();
  await vault.verifyScope();
  assert.equal((await vault.readFixed([key]))[key], "fixture");
  assert.deepEqual(
    calls.slice(1).map((c) => c.url.searchParams.get("secretPath")),
    ["/terminal", "/", "/orb", "/terminal"],
  );
  assert.ok(
    calls.every(
      (c) =>
        c.url.origin === "http://127.0.0.1:8093" && c.init.redirect === "error",
    ),
  );
  assert.equal(calls[1].init.headers.Authorization, "Bearer fixture-token");
});
test("rejects excessive root access", async () => {
  const { vault } = fixture({ rootStatus: 200 });
  await assert.rejects(vault.verifyScope());
  await assert.rejects(vault.readFixed([key]));
});
test("rejects unknown keys", async () => {
  const { vault } = fixture();
  await vault.verifyScope();
  await assert.rejects(vault.readFixed(["OTHER_SECRET"]));
});
test("rejects duplicate entries", async () => {
  const { vault } = fixture({
    entries: [
      { secretKey: key, secretValue: "a" },
      { secretKey: key, secretValue: "b" },
    ],
  });
  await vault.verifyScope();
  await assert.rejects(vault.readFixed([key]));
});
test("invalid writes are rejected before network calls", async () => {
  const { vault, calls } = fixture();
  await vault.verifyScope();
  await assert.rejects(vault.createFixed(key, "fixture"));
  await assert.rejects(vault.createTokenPair({}));
  assert.equal(calls.length, 4);
});
test("upstream errors never expose credential values", async () => {
  const vault = terminalVault({
    projectId: "12345678-1234-1234-1234-123456789abc",
    clientId: "id",
    clientSecret: "sensitive",
    fetcher: async () => {
      throw new Error("sensitive");
    },
  });
  await assert.rejects(vault.verifyScope(), {
    message: "Infisical request failed",
  });
});

const pairKey = "MANAGE_TERMINAL_ACCESS_CREDENTIALS";
const idKey = "MANAGE_TERMINAL_ACCESS_CLIENT_ID";
const secretKey = "MANAGE_TERMINAL_ACCESS_CLIENT_SECRET";
const pair = {
  secretKey: pairKey,
  secretValue: JSON.stringify({ clientId: "id", clientSecret: "secret" }),
};
test("decodes unified pair", async () => {
  const { vault } = fixture({ entries: [pair] });
  await vault.verifyScope();
  assert.deepEqual(
    { ...(await vault.readFixed([idKey, secretKey])) },
    { [idKey]: "id", [secretKey]: "secret" },
  );
});
for (const [name, entries] of [
  ["duplicate pair", [pair, pair]],
  ["malformed JSON", [{ ...pair, secretValue: "invalid" }]],
  ["incomplete pair", [{ ...pair, secretValue: '{"clientId":"id"}' }]],
  ["legacy split", [pair, { secretKey: idKey, secretValue: "id" }]],
]) {
  test("rejects " + name, async () => {
    const { vault } = fixture({ entries });
    await vault.verifyScope();
    await assert.rejects(vault.readFixed([idKey, secretKey]));
  });
}

function writable({ entries = [], writeStatus = 201, mutate = true } = {}) {
  const calls = [];
  const vault = terminalVault({
    projectId: "12345678-1234-1234-1234-123456789abc",
    clientId: "fixture",
    clientSecret: "fixture",
    fetcher: async (url, init) => {
      calls.push({ url, init });
      if (url.pathname.includes("login"))
        return Response.json({ accessToken: "mock" });
      if (init.method === "POST") {
        const body = JSON.parse(init.body);
        if (mutate && writeStatus < 300)
          entries.push({
            secretKey: url.pathname.split("/").at(-1),
            secretValue: body.secretValue,
          });
        return Response.json({}, { status: writeStatus });
      }
      return url.searchParams.get("secretPath") === "/terminal"
        ? Response.json({ secrets: entries })
        : new Response(null, { status: 403 });
    },
  });
  return { vault, calls, entries };
}
test("create HMAC with fixed scope and verify readback", async () => {
  const { vault, calls } = writable();
  await vault.verifyScope();
  await vault.createFixed(key, "a".repeat(64));
  const write = calls[5];
  assert.equal(write.url.pathname, "/api/v3/secrets/raw/" + key);
  assert.equal(write.init.method, "POST");
  assert.deepEqual(JSON.parse(write.init.body), {
    workspaceId: "12345678-1234-1234-1234-123456789abc",
    environment: "prod",
    secretPath: "/terminal",
    type: "shared",
    secretValue: "a".repeat(64),
  });
  assert.equal(calls[6].init.method, "GET");
  await assert.rejects(vault.createFixed(key, "b".repeat(64)));
  assert.equal(calls.filter((c) => c.init.method === "POST").length, 2);
});
test("create atomic JSON pair in one request", async () => {
  const { vault, entries } = writable();
  await vault.verifyScope();
  await vault.createTokenPair({ [idKey]: "id", [secretKey]: "secret" });
  assert.deepEqual(entries, [pair]);
  assert.deepEqual(
    { ...(await vault.readFixed([idKey, secretKey])) },
    { [idKey]: "id", [secretKey]: "secret" },
  );
});
test("reject split credentials appearing after preflight", async () => {
  const { vault, entries, calls } = writable();
  await vault.verifyScope();
  entries.push({ secretKey: idKey, secretValue: "id" });
  await assert.rejects(
    vault.createTokenPair({ [idKey]: "id", [secretKey]: "secret" }),
  );
  assert.equal(calls.filter((c) => c.init.method === "POST").length, 1);
});
test("write requires scope verification", async () => {
  const { vault, calls } = writable();
  await assert.rejects(vault.createFixed(key, "a".repeat(64)));
  assert.equal(calls.length, 0);
});
for (const options of [{ writeStatus: 409 }, { mutate: false }]) {
  test(
    "reject write conflict or failed readback without retry " +
      JSON.stringify(options),
    async () => {
      const { vault, calls } = writable(options);
      await vault.verifyScope();
      await assert.rejects(vault.createFixed(key, "a".repeat(64)));
      assert.equal(calls.filter((c) => c.init.method === "POST").length, 2);
    },
  );
}
