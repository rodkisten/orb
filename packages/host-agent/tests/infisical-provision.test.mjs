import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  persistInfisicalCredentials,
  persistInfisicalMachineIdentity,
} from "../src/infisical-provision.mjs";

test("persists universal auth atomically without duplicating keys", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-infisical-"));
  const envFile = join(root, "env");

  await persistInfisicalMachineIdentity(envFile, {
    clientId: "client-id-12345678",
    clientSecret: "client-secret-1234567890",
  });

  await persistInfisicalCredentials(envFile, {
    clientId: "client-id-87654321",
    clientSecret: "client-secret-0987654321",
  });

  const content = await readFile(envFile, "utf8");
  assert.equal(content.match(/^INFISICAL_CLIENT_ID=/gm)?.length, 1);
  assert.equal(content.match(/^INFISICAL_CLIENT_SECRET=/gm)?.length, 1);
  assert.doesNotMatch(content, /^INFISICAL_TOKEN=/m);
  assert.match(content, /INFISICAL_API_URL=http:\/\/127\.0\.0\.1:8093/);
  assert.match(content, /INFISICAL_DOMAIN=http:\/\/127\.0\.0\.1:8093/);
  assert.match(content, /INFISICAL_CLIENT_ID=client-id-87654321/);
  assert.match(content, /INFISICAL_CLIENT_SECRET=client-secret-0987654321/);

  const mode = (await stat(envFile)).mode & 0o777;
  assert.equal(mode, 0o600);
});

test("switches from universal auth to token without keeping stale credentials", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-infisical-"));
  const envFile = join(root, "env");

  await persistInfisicalCredentials(envFile, {
    clientId: "client-id-12345678",
    clientSecret: "client-secret-1234567890",
  });

  const result = await persistInfisicalCredentials(envFile, {
    token: "st.compatibility-token-1234567890",
  });

  assert.equal(result.authMode, "token");
  const content = await readFile(envFile, "utf8");
  assert.match(
    content,
    /^INFISICAL_TOKEN=st\.compatibility-token-1234567890$/m,
  );
  assert.doesNotMatch(content, /^INFISICAL_CLIENT_ID=/m);
  assert.doesNotMatch(content, /^INFISICAL_CLIENT_SECRET=/m);
});

test("rejects mixed authentication modes and unsafe values", async () => {
  const root = await mkdtemp(join(tmpdir(), "orb-host-infisical-"));
  const envFile = join(root, "env");

  await assert.rejects(
    persistInfisicalCredentials(envFile, {
      clientId: "client-id-12345678",
      clientSecret: "client-secret-1234567890",
      token: "st.compatibility-token-1234567890",
    }),
    /exactly one Infisical authentication mode/,
  );

  await assert.rejects(
    persistInfisicalCredentials(envFile, {
      token: "st.compatibility-token-1234567890",
      apiUrl: "https://secrets-kvm.migos.club",
    }),
    /Invalid Infisical loopback URL/,
  );

  await assert.rejects(
    persistInfisicalCredentials(envFile, {
      token: "bad\ntoken-1234567890",
    }),
    /Invalid Infisical token/,
  );
});
